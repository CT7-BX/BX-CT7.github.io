/* SPDX-License-Identifier: GPL-3.0-or-later
 * BX World Bridge — native adapter for Apollo Save Tool.
 * Original saves are mounted only to obtain model metadata. Imports create
 * a separate save identity and never replace an existing world.
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <ctype.h>
#include <dirent.h>
#include <time.h>
#include <errno.h>
#include <unistd.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <pthread.h>
#include <zip.h>
#include <orbis/NetCtl.h>
#include <orbis/SaveData.h>
#include <dbglogger_web.h>
#include "saves.h"
#include "menu.h"
#include "common.h"
#include "sfo.h"
#include "bx_world.h"
#include "bx_state.h"
#include "bx_fs.h"
#include "bx_world_page.h"

#define BX_TITLE "CUSA00265"
#define BX_PORT 8087
#define BX_ROOT "/data/bx-world/"
#define BX_MAX_INPUT (256ULL*1024*1024)
#define BX_MAX_BYTES (512ULL*1024*1024)
#define BX_MAX_ZIP (BX_MAX_BYTES+4*1024*1024)
#define BX_MAX_FILES 12000
#define BX_MAX_TEMPLATE (32ULL*1024*1024)
#define BX_MAX_PAIRS 8
#define BX_CHUNK_BYTES (1024*1024)
#define BX_CHUNK_IDLE 900
static pthread_mutex_t bx_pair_lock=PTHREAD_MUTEX_INITIALIZER;
static char bx_pair_dir[256];
static pthread_mutex_t bx_lock=PTHREAD_MUTEX_INITIALIZER;
static save_entry_t* bx_models[512];
static size_t bx_count;
static char bx_key[33];
/* Guarded by bx_lock. One bounded upload may be staged at a time. */
static struct {
    char id[33],model[32];
    uint64_t total,offset;
    time_t touched;
} bx_transfer;
static list_t* bx_owned_list;
extern int get_firmware_version(void);

static int reply(web_response_t* r,const char* text,const char* type)
{r->data=strdup(text);r->size=strlen(text);snprintf(r->type,sizeof(r->type),"%s",type);return r->data!=NULL;}
static int error_reply(web_response_t* r,const char* message)
{char b[512];snprintf(b,sizeof(b),"{\"ok\":false,\"error\":\"%s\"}",message);return reply(r,b,".json");}
static void json_escape(char* out,size_t cap,const char* s)
{size_t p=0;for(;s&&*s&&p+7<cap;s++){unsigned char c=*s;if(c=='"'||c=='\\'){out[p++]='\\';out[p++]=c;}else if(c<32){out[p++]=' ';}else out[p++]=c;}out[p]=0;}
static int random_hex(char* out,size_t bytes)
{unsigned char b[32];if(bytes>sizeof(b))return 0;int fd=open("/dev/urandom",O_RDONLY);if(fd<0)return 0;size_t got=0;while(got<bytes){ssize_t n=read(fd,b+got,bytes-got);if(n<=0){close(fd);return 0;}got+=n;}close(fd);for(size_t i=0;i<bytes;i++)snprintf(out+i*2,3,"%02x",b[i]);return 1;}
static int regular_file(const char* p)
{struct stat s;return bx_file_stat(p,&s)==0&&S_ISREG(s.st_mode);}
/* Each trusted browser receives its own random credential; the session code is never persisted. */
static int pair_path(char* out,size_t cap,const char* token)
{ return bx_pair_dir[0]&&bx_id_valid(token)&&snprintf(out,cap,"%s%s",bx_pair_dir,token)<(int)cap; }
static int pair_valid(const char* token)
{ char path[320];return pair_path(path,sizeof(path),token)&&regular_file(path); }
static int pair_count(int revoke)
{
    if(!bx_pair_dir[0])return -1;DIR* d=opendir(bx_pair_dir);if(!d)return -1;
    int count=0;struct dirent* e;char path[320];
    while((e=readdir(d))){
        if(!pair_path(path,sizeof(path),e->d_name)||!regular_file(path))continue;
        if(revoke){if(unlink(path))count++;}else count++;
    }
    closedir(d);return count;
}
static int pair_create(char token[33])
{
    int count=pair_count(0);if(count<0||count>=BX_MAX_PAIRS)return 0;
    if(!random_hex(token,16))return 0;
    char path[320];if(!pair_path(path,sizeof(path),token))return 0;
    int fd=open(path,O_WRONLY|O_CREAT|O_EXCL,0600);if(fd<0)return 0;
    int ok=fsync(fd)==0;if(close(fd))ok=0;
    if(!ok)unlink(path);return ok;
}
static int write_all(FILE* f,const void* data,size_t n)
{return fwrite(data,1,n,f)==n;}
static int copy_checked(const char* src,const char* dst)
{unsigned char b[8192];FILE* in=fopen(src,"rb");if(!in)return 0;if(mkdirs(dst)<0){fclose(in);return 0;}FILE* out=fopen(dst,"wb");if(!out){fclose(in);return 0;}size_t n;int ok=1;while((n=fread(b,1,sizeof(b),in)))if(!write_all(out,b,n)){ok=0;break;}else bx_state_progress(n);if(ferror(in)||fflush(out)||fsync(fileno(out)))ok=0;if(fclose(out))ok=0;fclose(in);return ok;}

/* Both ZIP directions reject symlinks; no traversal reaches the filesystem. */
static int safe_rel(const char* p)
{if(!p||!*p||*p=='/'||strlen(p)>180)return 0;const char* seg=p;for(const unsigned char* q=(const unsigned char*)p;;q++){if(*q=='\\'||*q==':'||(*q&&*q<32))return 0;if(*q=='/'||!*q){size_t n=(const char*)q-seg;if((n==1&&seg[0]=='.')||(n==2&&seg[0]=='.'&&seg[1]=='.')||(!n&&*q))return 0;seg=(const char*)q+1;if(!*q)break;}}return 1;}
static int add_tree(zip_t* z,const char* base,const char* rel,unsigned depth,int compression)
{if(depth>32)return 0;char path[512];if(snprintf(path,sizeof(path),"%s%s",base,rel)>=(int)sizeof(path))return 0;struct stat s;if(bx_file_stat(path,&s))return 0;if(S_ISREG(s.st_mode)){zip_source_t* source=zip_source_file(z,path,0,0);if(!source)return 0;zip_int64_t i=zip_file_add(z,rel,source,ZIP_FL_ENC_UTF_8);if(i<0){zip_source_free(source);return 0;}return zip_set_file_compression(z,i,compression,compression==ZIP_CM_DEFLATE?6:0)==0;}if(!S_ISDIR(s.st_mode))return 0;DIR* d=opendir(path);if(!d)return 0;struct dirent* e;int ok=1;while(ok&&(e=readdir(d))){if(!strcmp(e->d_name,".")||!strcmp(e->d_name,".."))continue;char child[256];int n=snprintf(child,sizeof(child),"%s%s%s",rel,*rel?"/":"",e->d_name);if(n<0||n>=(int)sizeof(child)||!safe_rel(child)||!add_tree(z,base,child,depth+1,compression))ok=0;}closedir(d);return ok;}

/* Discover a single Bedrock world inside the mounted save, without following symlinks. */
typedef struct {
    char root[181],level[181];
    unsigned visited,dirs,levels,invalid,errors,matches,limited;
    int first_errno;
    uint64_t size;
} bx_layout;
static uint32_t layout_le32(const unsigned char* p)
{return (uint32_t)p[0]|(uint32_t)p[1]<<8|(uint32_t)p[2]<<16|(uint32_t)p[3]<<24;}
static int layout_level(const char* path,uint64_t* size)
{
    struct stat st;
    if(bx_file_stat(path,&st))return errno==ENOENT?0:-1;
    if(!S_ISREG(st.st_mode)||st.st_size<12||st.st_size>16*1024*1024)return -1;
    unsigned char b[9];FILE* f=fopen(path,"rb");if(!f)return -1;
    int ok=fread(b,1,sizeof(b),f)==sizeof(b);fclose(f);
    if(!ok||b[8]!=10||8ULL+layout_le32(b+4)!=(uint64_t)st.st_size)return -1;
    *size=(uint64_t)st.st_size;return 1;
}
static int layout_join(char* dst,size_t cap,const char* a,const char* b)
{int n=snprintf(dst,cap,"%s%s",a,b);return n>=0&&(size_t)n<cap;}
static void layout_scan(const char* base,const char* rel,unsigned depth,bx_layout* r)
{
    if(depth>12||r->visited>=12000){r->limited=1;return;}
    if(r->matches>1||r->limited)return;
    char dir[512],path[512],candidate[181];
    if(!layout_join(dir,sizeof(dir),base,rel)){r->limited=1;return;}
    DIR* d=opendir(dir);if(!d){if(!r->first_errno)r->first_errno=errno;r->errors++;return;}r->dirs++;
    uint64_t size=0;int current=0,old=0;
    errno=0;
    if(layout_join(path,sizeof(path),dir,"level.dat"))current=layout_level(path,&size);
    else r->limited=1;
    if(current<0&&errno&&!r->first_errno)r->first_errno=errno;
    if(current!=0)r->levels++;
    if(current<0)r->invalid++;
    if(current!=1){
        errno=0;
        if(layout_join(path,sizeof(path),dir,"level.dat_old"))old=layout_level(path,&size);
        else r->limited=1;
        if(old<0&&errno&&!r->first_errno)r->first_errno=errno;
        if(old!=0)r->levels++;
        if(old<0)r->invalid++;
    }
    if(current==1||old==1){
        const char* name=current==1?"level.dat":"level.dat_old";
        struct stat db;
        int db_ok=layout_join(path,sizeof(path),dir,"db")&&!bx_file_stat(path,&db)&&S_ISDIR(db.st_mode);
        if(db_ok&&layout_join(path,sizeof(path),dir,"db/CURRENT")&&regular_file(path)
           &&layout_join(candidate,sizeof(candidate),rel,name)&&safe_rel(candidate)){
            r->matches++;
            if(r->matches==1){snprintf(r->root,sizeof(r->root),"%s",rel);snprintf(r->level,sizeof(r->level),"%s",candidate);r->size=size;}
        }else r->invalid++;
    }
    struct dirent* e;
    while(!r->limited&&r->matches<2){
        errno=0;e=readdir(d);if(!e){if(errno)r->errors++;break;}
        if(!strcmp(e->d_name,".")||!strcmp(e->d_name,".."))continue;
        if(++r->visited>12000){r->limited=1;break;}
        if(!strcmp(e->d_name,"sce_sys")||!strcmp(e->d_name,"db"))continue;
        if(!layout_join(candidate,sizeof(candidate),rel,e->d_name)||!safe_rel(candidate)||
           !layout_join(path,sizeof(path),base,candidate)){r->limited=1;break;}
        struct stat st;if(bx_file_stat(path,&st)){if(!r->first_errno)r->first_errno=errno;r->errors++;continue;}
        if(!S_ISDIR(st.st_mode))continue;
        size_t n=strlen(candidate);if(n+1>=sizeof(candidate)){r->limited=1;break;}
        candidate[n]='/';candidate[n+1]=0;
        layout_scan(base,candidate,depth+1,r);
    }
    closedir(d);
}
static int layout_find(const char* base,bx_layout* r)
{
    memset(r,0,sizeof(*r));layout_scan(base,"",0,r);
    return r->matches==1&&!r->limited&&!r->errors;
}
/* The archive is normalized for the existing browser parser. */
static int layout_zip_level(zip_t* z,const char* base,const bx_layout* r)
{
    char path[512];if(!layout_join(path,sizeof(path),base,r->level))return 0;
    zip_source_t* source=zip_source_file(z,path,0,0);if(!source)return 0;
    zip_int64_t i=zip_file_add(z,"level.dat",source,ZIP_FL_ENC_UTF_8);
    if(i<0){zip_source_free(source);return 0;}
    if(zip_set_file_compression(z,i,ZIP_CM_DEFLATE,6))return 0;
    char* desc=strdup(r->level);if(!desc)return 0;
    source=zip_source_buffer(z,desc,strlen(desc),1);
    if(!source){free(desc);return 0;}
    i=zip_file_add(z,"bx-model-layout.txt",source,ZIP_FL_ENC_UTF_8);
    if(i<0){zip_source_free(source);return 0;}
    return 1;
}
static char layout_error[256];
static int tree_size(const char* base,unsigned depth,uint64_t* total,unsigned* count);
/* NULL means success. Always unmount, including on metadata and ZIP errors. */
static const char* template_zip(save_entry_t* model,const char* dst,bx_layout* layout)
{
    char mount[ORBIS_SAVE_DATA_DIRNAME_DATA_MAXSIZE],base[256],path[512];
    if(!orbis_SaveMount(model,ORBIS_SAVE_DATA_MOUNT_MODE_RDONLY,mount))
        return "MODELO_MONTAGEM: Nao foi possivel montar o save. Feche o Minecraft e selecione um mundo novo.";
    snprintf(base,sizeof(base),APOLLO_SANDBOX_PATH,mount);
    const char* err=NULL;struct stat st;uint64_t total=0;unsigned count=0;
    if(!layout_find(base,layout)){
        snprintf(layout_error,sizeof(layout_error),"MODELO_LEVEL: pastas=%u entradas=%u level=%u invalidos=%u candidatos=%u erros=%u limite=%u errno=%d. %s",
            layout->dirs,layout->visited,layout->levels,layout->invalid,layout->matches,layout->errors,layout->limited,layout->first_errno,
            layout->matches>1?"Mais de um mundo encontrado.":layout->limited?"Busca limitada; estrutura nao reconhecida.":layout->errors?"Falha de acesso ao save.":"Nenhum level valido junto de db/CURRENT.");
        err=layout_error;
    }else total=layout->size;
    snprintf(path,sizeof(path),"%ssce_sys",base);
    if(!err&&(bx_file_stat(path,&st)||!S_ISDIR(st.st_mode)))err="MODELO_SFO: pasta sce_sys ausente ou invalida.";
    snprintf(path,sizeof(path),"%ssce_sys/param.sfo",base);
    if(!err&&(!regular_file(path)||bx_file_stat(path,&st)||st.st_size<=0||st.st_size>65536))
        err="MODELO_SFO: param.sfo ausente ou invalido.";
    snprintf(path,sizeof(path),"%ssce_sys/keystone",base);
    if(!err&&(!regular_file(path)||bx_file_stat(path,&st)||st.st_size<=0))
        err="MODELO_KEYSTONE: metadados obrigatorios ausentes.";
    snprintf(path,sizeof(path),"%ssce_sys/",base);
    if(!err&&(!tree_size(path,0,&total,&count)||total>BX_MAX_TEMPLATE||count>=BX_MAX_FILES))
        err="MODELO_LIMITE: metadados invalidos ou acima de 32 MiB.";
    zip_t* z=NULL;
    if(!err){
        z=zip_open(dst,ZIP_CREATE|ZIP_TRUNCATE,NULL);
        if(!z)err="MODELO_ZIP: falha ao criar arquivo temporario.";
    }
    if(z){
        if(!layout_zip_level(z,base,layout)||!add_tree(z,base,"sce_sys",0,ZIP_CM_DEFLATE))
            err="MODELO_LEITURA: falha ao ler arquivos do modelo.";
        if(err)zip_discard(z);
        else if(zip_close(z)){zip_discard(z);err="MODELO_ZIP: falha ao finalizar o ZIP de metadados.";}
    }
    if(!orbis_SaveUmount(mount))err="MODELO_DESMONTAGEM: falha ao liberar o save. Reinicie o BX antes de repetir.";
    if(err)unlink(dst);
    return err;
}

static int receive_zip(web_request_t* req,const char* path)
{if(req->content_length<=0||(uint64_t)req->content_length>BX_MAX_ZIP)return 0;FILE* f=fopen(path,"wb");if(!f)return 0;unsigned char b[8192];uint64_t got=0;int n,ok=1;while((n=web_body_read(req,b,sizeof(b)))>0){got+=n;bx_state_progress(n);if(got>BX_MAX_ZIP||!write_all(f,b,n)){ok=0;break;}}if(n<0||got!=(uint64_t)req->content_length||fflush(f)||fsync(fileno(f)))ok=0;if(fclose(f))ok=0;return ok;}

/* Flat archive: level.dat, db/, packs and sce_sys/. No outer export folders. */
static int extract_checked(const char* zip_path,const char* dest,uint64_t* expanded,int skip_sony)
{zip_t* z=zip_open(zip_path,ZIP_RDONLY|ZIP_CHECKCONS,NULL);if(!z)return 0;zip_int64_t count=zip_get_num_entries(z,0);int ok=count>0&&count<=BX_MAX_FILES;uint64_t total=0;unsigned char buf[8192];
 for(zip_uint64_t i=0;ok&&i<(zip_uint64_t)count;i++){
  zip_stat_t st;zip_stat_init(&st);if(zip_stat_index(z,i,0,&st)||!safe_rel(st.name)||st.encryption_method!=ZIP_EM_NONE||(st.comp_method!=ZIP_CM_STORE&&st.comp_method!=ZIP_CM_DEFLATE)||st.size>BX_MAX_BYTES){ok=0;break;}
  if(st.size>BX_MAX_BYTES-total){ok=0;break;}total+=st.size;if(total>BX_MAX_BYTES){ok=0;break;}zip_uint8_t os;zip_uint32_t attr;if(zip_file_get_external_attributes(z,i,0,&os,&attr)==0&&os==ZIP_OPSYS_UNIX&&((attr>>16)&0170000)==0120000){ok=0;break;}
  for(zip_uint64_t j=0;j<i;j++)if(!strcmp(st.name,zip_get_name(z,j,0))){ok=0;break;}if(!ok)break;
  if(skip_sony&&(!strcmp(st.name,"sce_sys")||!strncmp(st.name,"sce_sys/",8)))continue;
  char path[512];if(snprintf(path,sizeof(path),"%s%s",dest,st.name)>=(int)sizeof(path)){ok=0;break;}size_t len=strlen(st.name);if(st.name[len-1]=='/'){if(mkdirs(path)<0)ok=0;continue;}
  if(mkdirs(path)<0){ok=0;break;}FILE* f=fopen(path,"wb");zip_file_t* in=zip_fopen_index(z,i,0);if(!f||!in){if(f)fclose(f);if(in)zip_fclose(in);ok=0;break;}zip_int64_t n;uint64_t got=0;while((n=zip_fread(in,buf,sizeof(buf)))>0){got+=n;if(got>st.size||!write_all(f,buf,n)){ok=0;break;}}if(n<0||got!=st.size||fflush(f)||fsync(fileno(f)))ok=0;if(zip_fclose(in))ok=0;if(fclose(f))ok=0;
 }zip_close(z);*expanded=total;return ok;}

static uint16_t le16(const unsigned char* p){return p[0]|p[1]<<8;}
static uint32_t le32(const unsigned char* p){return (uint32_t)p[0]|(uint32_t)p[1]<<8|(uint32_t)p[2]<<16|(uint32_t)p[3]<<24;}
static void put32(unsigned char* p,uint32_t v){for(int i=0;i<4;i++)p[i]=(v>>(8*i))&255;}
static unsigned char* sfo_field(unsigned char* b,size_t n,const char* name,uint32_t* max)
{if(n<20||memcmp(b,"\0PSF",4))return NULL;uint32_t kt=le32(b+8),dt=le32(b+12),count=le32(b+16);if(count>512||20ULL+count*16>kt||kt>dt||dt>n)return NULL;for(uint32_t i=0;i<count;i++){unsigned char* e=b+20+i*16;uint64_t k=(uint64_t)kt+le16(e),v=(uint64_t)dt+le32(e+12);uint32_t cap=le32(e+8),len=le32(e+4);if(k>=dt||!memchr(b+k,0,dt-k)||len>cap||v+cap>n)return NULL;if(!strcmp((char*)b+k,name)){*max=cap;return b+v;}}return NULL;}
static int patch_metadata(const char* path,const char* new_id,uint32_t blocks)
{FILE* f=fopen(path,"rb");if(!f)return 0;fseek(f,0,SEEK_END);long n=ftell(f);rewind(f);if(n<=0||n>65536){fclose(f);return 0;}unsigned char* b=malloc(n);if(!b){fclose(f);return 0;}int ok=fread(b,1,n,f)==(size_t)n;fclose(f);uint32_t cap=0;unsigned char* title=ok?sfo_field(b,n,"TITLE_ID",&cap):NULL;if(!title||cap<10||memcmp(title,BX_TITLE,10))ok=0;unsigned char* dir=ok?sfo_field(b,n,"SAVEDATA_DIRECTORY",&cap):NULL;if(!dir||cap<strlen(new_id)+1)ok=0;else{memset(dir,0,cap);memcpy(dir,new_id,strlen(new_id));}
 unsigned char* value=ok?sfo_field(b,n,"SAVEDATA_BLOCKS",&cap):NULL;if(!value||cap<4)ok=0;else put32(value,blocks);
 if(ok){/* keep SFO data_len consistent for the rewritten directory */uint32_t kt=le32(b+8),count=le32(b+16);for(uint32_t i=0;i<count;i++){unsigned char* e=b+20+i*16;if(!strcmp((char*)b+kt+le16(e),"SAVEDATA_DIRECTORY"))put32(e+4,strlen(new_id)+1);}f=fopen(path,"wb");if(!f)ok=0;else{ok=write_all(f,b,n)&&!fflush(f)&&!fsync(fileno(f));if(fclose(f))ok=0;}}
 free(b);return ok;}

static int copy_tree(const char* src,const char* dst,unsigned depth,int skip_sony)
{if(depth>32)return 0;DIR* d=opendir(src);if(!d)return 0;struct dirent* e;int ok=1;while(ok&&(e=readdir(d))){if(!strcmp(e->d_name,".")||!strcmp(e->d_name,"..")||(skip_sony&&depth==0&&!strcmp(e->d_name,"sce_sys")))continue;char a[512],b[512];if(snprintf(a,sizeof(a),"%s%s",src,e->d_name)>=(int)sizeof(a)||snprintf(b,sizeof(b),"%s%s",dst,e->d_name)>=(int)sizeof(b)){ok=0;break;}struct stat st;if(bx_file_stat(a,&st))ok=0;else if(S_ISREG(st.st_mode))ok=copy_checked(a,b);else if(S_ISDIR(st.st_mode)){ok=strlcat(a,"/",sizeof(a))<sizeof(a)&&strlcat(b,"/",sizeof(b))<sizeof(b)&&mkdirs(b)>=0&&copy_tree(a,b,depth+1,skip_sony);}else ok=0;}closedir(d);return ok;}
static void remove_job(const char* root,unsigned depth)
{if(depth>32||strncmp(root,BX_ROOT "jobs/",strlen(BX_ROOT "jobs/")))return;DIR* d=opendir(root);if(!d)return;struct dirent* e;while((e=readdir(d))){if(!strcmp(e->d_name,".")||!strcmp(e->d_name,".."))continue;char p[512];if(snprintf(p,sizeof(p),"%s%s",root,e->d_name)>=(int)sizeof(p))continue;struct stat s;if(bx_file_stat(p,&s))continue;if(S_ISDIR(s.st_mode)){strlcat(p,"/",sizeof(p));remove_job(p,depth+1);rmdir(p);}else unlink(p);}closedir(d);}

static int save_name_valid(const char* name)
{
    if(!name)return 0;
    size_t n=strlen(name);
    if(n<16||n>=32||strncmp(name,"BedrockWorld",12)||name[n-3]!='@'||name[n-2]!='P'||name[n-1]<'1'||name[n-1]>'4')return 0;
    for(size_t i=12;i<n-3;i++)if(!isalnum((unsigned char)name[i])&&name[i]!='_'&&name[i]!='-')return 0;
    return 1;
}
static void index_models(list_t* list)
{
    bx_count=0;list_node_t* node;save_entry_t* item;
    if(list)for(node=list_head(list);(item=list_get(node));node=list_next(node))
        if(bx_count<512&&item->type==FILE_TYPE_PS4&&(item->flags&SAVE_FLAG_HDD)&&
           item->title_id&&!strcmp(item->title_id,BX_TITLE)&&save_name_valid(item->dir_name))bx_models[bx_count++]=item;
}
static void refresh_models(void)
{
    char path[256];snprintf(path,sizeof(path),SAVES_DB_PATH,apollo_config.user_id);
    list_t* next=ReadUserList(path);
    if(!next)return;
    if(bx_owned_list)UnloadGameList(bx_owned_list);
    bx_owned_list=next;index_models(next);
}
static save_entry_t* model_by_id(const char* id)
{
    if(!save_name_valid(id))return NULL;
    for(size_t i=0;i<bx_count;i++)if(!strcmp(bx_models[i]->dir_name,id))return bx_models[i];
    return NULL;
}
static int files_equal(const char* a,const char* b)
{
    FILE* x=fopen(a,"rb");FILE* y=fopen(b,"rb");
    if(!x||!y){if(x)fclose(x);if(y)fclose(y);return 0;}
    unsigned char xb[8192],yb[8192];int ok=1;size_t n,m;
    do{n=fread(xb,1,sizeof(xb),x);m=fread(yb,1,sizeof(yb),y);if(n!=m||memcmp(xb,yb,n)){ok=0;break;}}while(n);
    if(ferror(x)||ferror(y))ok=0;fclose(x);fclose(y);return ok;
}
static int verify_tree(const char* src,const char* dst,unsigned depth,int skip_sony)
{
    if(depth>32)return 0;DIR* d=opendir(src);if(!d)return 0;
    struct dirent* e;int ok=1;
    while(ok&&(e=readdir(d))){
        if(!strcmp(e->d_name,".")||!strcmp(e->d_name,"..")||(skip_sony&&depth==0&&!strcmp(e->d_name,"sce_sys")))continue;
        char a[512],b[512];struct stat st,other;
        if(snprintf(a,sizeof(a),"%s%s",src,e->d_name)>=(int)sizeof(a)||snprintf(b,sizeof(b),"%s%s",dst,e->d_name)>=(int)sizeof(b)){ok=0;break;}
        if(bx_file_stat(a,&st)||bx_file_stat(b,&other)){ok=0;break;}
        if(S_ISREG(st.st_mode))ok=S_ISREG(other.st_mode)&&st.st_size==other.st_size&&files_equal(a,b);
        else if(S_ISDIR(st.st_mode)&&S_ISDIR(other.st_mode)){ok=strlcat(a,"/",sizeof(a))<sizeof(a)&&strlcat(b,"/",sizeof(b))<sizeof(b)&&verify_tree(a,b,depth+1,skip_sony);}
        else ok=0;
    }
    closedir(d);return ok;
}
static int tree_size(const char* base,unsigned depth,uint64_t* total,unsigned* count)
{
    if(depth>32)return 0;DIR* d=opendir(base);if(!d)return 0;
    struct dirent* e;int ok=1;
    while(ok&&(e=readdir(d))){
        if(!strcmp(e->d_name,".")||!strcmp(e->d_name,".."))continue;
        char path[512];struct stat st;
        if(snprintf(path,sizeof(path),"%s%s",base,e->d_name)>=(int)sizeof(path)||bx_file_stat(path,&st)){ok=0;break;}
        if(S_ISREG(st.st_mode)){
            *total+=(uint64_t)st.st_size;(*count)++;
            if(*total>BX_MAX_BYTES||*count>BX_MAX_FILES)ok=0;
        }else if(S_ISDIR(st.st_mode)){strlcat(path,"/",sizeof(path));ok=tree_size(path,depth+1,total,count);}
        else ok=0;
    }
    closedir(d);return ok;
}
static int backup_path(char* out,size_t size,const char* id,const char* suffix)
{
    return bx_id_valid(id)&&snprintf(out,size,BX_ROOT "backups/%s%s",id,suffix)<(int)size;
}
static int create_backup(save_entry_t* model,const char* id)
{
    char path[320],pending[320],mount[ORBIS_SAVE_DATA_DIRNAME_DATA_MAXSIZE],base[256];
    if(!backup_path(path,sizeof(path),id,".zip")||!backup_path(pending,sizeof(pending),id,".pending"))return 0;
    if(regular_file(path))return 1;
    if(!orbis_SaveMount(model,ORBIS_SAVE_DATA_MOUNT_MODE_RDONLY,mount))return 0;
    snprintf(base,sizeof(base),APOLLO_SANDBOX_PATH,mount);
    uint64_t total=0;unsigned count=0;int ok=tree_size(base,0,&total,&count);
    zip_t* z=ok?zip_open(pending,ZIP_CREATE|ZIP_TRUNCATE,NULL):NULL;
    if(!z)ok=0;
    if(ok)ok=add_tree(z,base,"",0,ZIP_CM_DEFLATE);
    if(z){if(ok){if(zip_close(z)){zip_discard(z);ok=0;}}else zip_discard(z);}
    if(!orbis_SaveUmount(mount))ok=0;
    struct stat st;if(ok&&(bx_file_stat(pending,&st)||(uint64_t)st.st_size>BX_MAX_INPUT))ok=0;
    if(ok)ok=rename(pending,path)==0;
    if(!ok)unlink(pending);
    return ok;
}
static int validate_world(const char* stage,const char* local_model)
{
    char path[512];unsigned char header[9],model_header[9];
    snprintf(path,sizeof(path),"%slevel.dat",stage);FILE* f=fopen(path,"rb");
    if(!f)return 0;int ok=fread(header,1,sizeof(header),f)==sizeof(header);fclose(f);
    f=fopen(local_model,"rb");if(!f)return 0;ok=ok&&fread(model_header,1,sizeof(model_header),f)==sizeof(model_header);fclose(f);
    if(!ok||header[8]!=10||le32(header)>le32(model_header))return 0;
    struct stat st;if(bx_file_stat(path,&st)||(uint64_t)st.st_size!=8ULL+le32(header+4)||st.st_size>16*1024*1024)return 0;
    snprintf(path,sizeof(path),"%sdb/CURRENT",stage);f=fopen(path,"rb");if(!f)return 0;
    char manifest[80];size_t n=fread(manifest,1,sizeof(manifest)-1,f);int eof=feof(f);fclose(f);manifest[n]=0;
    while(n&&(manifest[n-1]=='\n'||manifest[n-1]=='\r'))manifest[--n]=0;
    if(!eof||strncmp(manifest,"MANIFEST-",9)||n<=9)return 0;
    for(size_t i=9;i<n;i++)if(!isdigit((unsigned char)manifest[i]))return 0;
    snprintf(path,sizeof(path),"%sdb/%s",stage,manifest);return regular_file(path);
}
/* Reject destination paths that would truncate before allocating a new save. */
static int install_paths_fit(const char* src,size_t prefix,unsigned depth)
{
    if(depth>32||prefix>=511)return 0;
    DIR* d=opendir(src);if(!d)return 0;
    int ok=1;struct dirent* e;
    while(ok){
        errno=0;e=readdir(d);if(!e){if(errno)ok=0;break;}
        if(!strcmp(e->d_name,".")||!strcmp(e->d_name,"..")||(depth==0&&!strcmp(e->d_name,"sce_sys")))continue;
        char path[512];struct stat st;size_t len=strlen(e->d_name);
        if(prefix+len>=511||!layout_join(path,sizeof(path),src,e->d_name)||bx_file_stat(path,&st)){ok=0;break;}
        if(S_ISDIR(st.st_mode)){
            size_t n=strlen(path);if(n+1>=sizeof(path)){ok=0;break;}path[n]='/';path[n+1]=0;
            ok=install_paths_fit(path,prefix+len+1,depth+1);
        }else if(!S_ISREG(st.st_mode))ok=0;
    }
    closedir(d);return ok;
}
static int install_new(const char* stage,uint64_t total,save_entry_t* model,const bx_layout* layout,char* id,size_t id_size)
{
    char random[17],key[256],mount[ORBIS_SAVE_DATA_DIRNAME_DATA_MAXSIZE],target[256],path[512];
    if(!random_hex(random,5))return 0;
    snprintf(id,id_size,"BedrockWorld%s%s",random,strrchr(model->dir_name,'@'));
    snprintf(key,sizeof(key),SAVES_PATH_HDD "%s/%s.bin",apollo_config.user_id,BX_TITLE,id);
    if(access(key,F_OK)==0)return 0;
    int target_len=snprintf(target,sizeof(target),APOLLO_SANDBOX_PATH,id);
    if(target_len<0||(size_t)target_len>=sizeof(target)||!install_paths_fit(stage,(size_t)target_len+strlen(layout->root),0))return 0;
    save_entry_t save={0};save.title_id=BX_TITLE;save.dir_name=id;
    save.blocks=(uint32_t)((total+32*1024*1024+BX_MAX_FILES*4096ULL+32767)/32768);
    save.flags=SAVE_FLAG_PS4|SAVE_FLAG_HDD;save.type=FILE_TYPE_PS4;
    snprintf(path,sizeof(path),"%ssce_sys/param.sfo",stage);
    if(!patch_metadata(path,id,save.blocks)||!bx_state_update(BX_CREATING,0,total,NULL,id))return 0;
    if(!orbis_SaveMount(&save,ORBIS_SAVE_DATA_MOUNT_MODE_RDWR|ORBIS_SAVE_DATA_MOUNT_MODE_CREATE2|ORBIS_SAVE_DATA_MOUNT_MODE_COPY_ICON,mount))return 0;
    snprintf(target,sizeof(target),APOLLO_SANDBOX_PATH,mount);
    char world_target[512],meta_source[512],meta_target[512];
    int ok=layout_join(world_target,sizeof(world_target),target,layout->root)
        &&layout_join(meta_source,sizeof(meta_source),stage,"sce_sys/")
        &&layout_join(meta_target,sizeof(meta_target),target,"sce_sys/");
    if(ok)ok=bx_state_update(BX_COPYING,0,total,NULL,id)&&mkdirs(world_target)>=0
        &&mkdirs(meta_target)>=0&&copy_tree(stage,world_target,0,1)&&copy_tree(meta_source,meta_target,0,0);
    if(ok)ok=bx_state_update(BX_VERIFYING,total,total,NULL,id)&&verify_tree(stage,world_target,0,1)&&verify_tree(meta_source,meta_target,0,0);
    if(ok)ok=bx_state_update(BX_FINALIZING,total,total,NULL,id);
    snprintf(path,sizeof(path),"%ssce_sys/param.sfo",target);
    sfo_patch_t patch={.user_id=apollo_config.user_id,.account_id=apollo_config.account_id,.psid=(uint8_t*)apollo_config.psid,.directory=id};
    if(ok)ok=patch_sfo(path,&patch)>=0;
    char name[256]="Mundo BX";snprintf(path,sizeof(path),"%slevelname.txt",world_target);FILE* f=fopen(path,"rb");
    if(f){size_t n=fread(name,1,sizeof(name)-1,f);name[n]=0;fclose(f);for(char* p=name;*p;p++)if((unsigned char)*p<32)*p=' ';}
    if(ok)ok=orbis_UpdateSaveParams(&save,"Minecraft",name,"Importado pelo BX World Bridge",0);
    if(ok){char a[512],b[512];snprintf(a,sizeof(a),"%ssce_sys/icon0.png",target);snprintf(b,sizeof(b),SAVE_ICON_PATH_HDD "%s/%s_icon0.png",apollo_config.user_id,BX_TITLE,id);if(regular_file(a))ok=copy_checked(a,b);}
    int unmounted=orbis_SaveUmount(mount);
    /* Never delete a still-mounted save after an unmount failure. */
    if(!unmounted)return 0;
    if(!ok)orbis_SaveDelete(&save);
    return ok;
}
static char* record_json(const bx_record* r)
{
    char error[1400],save[400],model[200];
    json_escape(error,sizeof(error),r->error);json_escape(save,sizeof(save),r->save_id);json_escape(model,sizeof(model),r->model);
    char* out=malloc(4096);if(!out)return NULL;
    snprintf(out,4096,"{\"ok\":true,\"found\":true,\"jobId\":\"%s\",\"status\":\"%s\",\"failedStage\":\"%s\",\"installed\":%s,\"progress\":%u,\"done\":%llu,\"total\":%llu,\"started\":%llu,\"updated\":%llu,\"model\":\"%s\",\"saveId\":\"%s\",\"error\":\"%s\"}",
        r->id,bx_phase_name(r->phase),bx_phase_name(r->failed_phase),r->phase==BX_COMPLETE?"true":"false",bx_percent(r),
        (unsigned long long)r->done,(unsigned long long)r->total,(unsigned long long)r->started,(unsigned long long)r->updated,model,save,error);
    return out;
}
static int record_reply(web_response_t* res,const bx_record* record)
{
    char* text=record_json(record);if(!text)return 0;
    res->data=text;res->size=strlen(text);strcpy(res->type,".json");return 1;
}
static int import_error(web_response_t* res,const char* id,const char* error)
{
    bx_record r;
    if(bx_state_get(id,&r)&&r.phase<BX_COMPLETE)bx_state_update(BX_ERROR,r.done,r.total,error,NULL);
    if(bx_state_get(id,&r))return record_reply(res,&r);
    return error_reply(res,error);
}
static int history_reply(web_response_t* res)
{
    bx_record* records=calloc(32,sizeof(bx_record));if(!records)return 0;
    size_t count=bx_state_list(records,32);char* json=NULL;size_t length=0;
    int ok=web_printf(&json,&length,"{\"ok\":true,\"jobs\":[");
    for(size_t i=0;ok&&i<count;i++){char* item=record_json(&records[i]);if(!item){ok=0;break;}ok=web_printf(&json,&length,"%s%s",i?",":"",item);free(item);}
    if(ok)ok=web_printf(&json,&length,"]}");free(records);
    if(!ok){free(json);return 0;}res->data=json;res->size=length;strcpy(res->type,".json");return 1;
}
static int backups_reply(web_response_t* res)
{
    DIR* dir=opendir(BX_ROOT "backups/");char* json=NULL;size_t length=0,count=0;
    int ok=web_printf(&json,&length,"{\"ok\":true,\"backups\":[");
    if(dir){struct dirent* e;while(ok&&count<128&&(e=readdir(dir))){
        if(strlen(e->d_name)!=36||strcmp(e->d_name+32,".zip"))continue;
        char id[33],path[320];memcpy(id,e->d_name,32);id[32]=0;struct stat st;
        if(!backup_path(path,sizeof(path),id,".zip")||bx_file_stat(path,&st)||!S_ISREG(st.st_mode))continue;
        ok=web_printf(&json,&length,"%s{\"id\":\"%s\",\"bytes\":%llu,\"created\":%llu}",count?",":"",id,(unsigned long long)st.st_size,(unsigned long long)st.st_mtime);count++;
    }closedir(dir);}
    if(ok)ok=web_printf(&json,&length,"]}");
    if(!ok){free(json);return 0;}res->data=json;res->size=length;strcpy(res->type,".json");return 1;
}
static int worlds_reply(web_response_t* res)
{
    refresh_models();char* json=NULL;size_t length=0;
    int ok=web_printf(&json,&length,"{\"ok\":true,\"version\":\"0.8.0\",\"worlds\":[");
    for(size_t i=0;ok&&i<bx_count;i++){char name[1024],id[256];json_escape(name,sizeof(name),bx_models[i]->name);json_escape(id,sizeof(id),bx_models[i]->dir_name);
        ok=web_printf(&json,&length,"%s{\"id\":\"%s\",\"name\":\"%s\",\"saveId\":\"%s\"}",i?",":"",id,name,id);
    }
    if(ok)ok=web_printf(&json,&length,"]}");
    if(!ok){free(json);return 0;}res->data=json;res->size=length;strcpy(res->type,".json");return 1;
}
/* Test only a private temporary file. Never touch an existing game save. */
static int fscheck_reply(web_response_t* res)
{
    char nonce[33],path[256],json[256];const char* stage="random";
    int passed=0,code=0,created=0,fd=-1;
    struct stat st;unsigned char data[8]={0x42,0x58,1,2,3,4,5,6},got[8];
    errno=0;
    if(!random_hex(nonce,16))goto done;
    snprintf(path,sizeof(path),BX_ROOT "history/fscheck-%s.tmp",nonce);
    stage="create";fd=open(path,O_RDWR|O_CREAT|O_EXCL,0600);if(fd<0)goto done;created=1;
    stage="write";if(write(fd,data,sizeof(data))!=(ssize_t)sizeof(data)||fsync(fd))goto done;
    stage="read";if(lseek(fd,0,SEEK_SET)<0||read(fd,got,sizeof(got))!=(ssize_t)sizeof(got)||memcmp(data,got,sizeof(data)))goto done;
    stage="descriptor";if(fstat(fd,&st)||!S_ISREG(st.st_mode))goto done;
    stage="path";if(bx_file_stat(path,&st)||!S_ISREG(st.st_mode)||st.st_size!=sizeof(data))goto done;
    stage="directory";if(bx_file_stat(BX_ROOT "history/",&st)||!S_ISDIR(st.st_mode))goto done;
    stage="complete";passed=1;
done:
    if(!passed)code=errno;
    if(fd>=0&&close(fd)&&passed){stage="close";code=errno;passed=0;}
    if(created&&unlink(path)&&passed){stage="cleanup";code=errno;passed=0;}
    snprintf(json,sizeof(json),"{\"ok\":true,\"passed\":%s,\"stage\":\"%s\",\"errno\":%d}",passed?"true":"false",stage,code);
    return reply(res,json,".json");
}
static void clear_transfer(void)
{
    if(!bx_transfer.id[0])return;
    char path[300];
    snprintf(path,sizeof(path),BX_ROOT "jobs/%s/",bx_transfer.id);
    remove_job(path,0);
    rmdir(path);
    memset(&bx_transfer,0,sizeof(bx_transfer));
}

static int chunk_reply(web_request_t* req,web_response_t* res,const char* route)
{
    char model[32]={0},id[33]={0},extra;
    unsigned long long total,at;
    if(sscanf(route,"chunk/%31[^/]/%32[0-9a-f]/%10llu/%10llu%c",model,id,&total,&at,&extra)!=4
        ||!bx_id_valid(id)||!total||total>BX_MAX_ZIP||at>total)
        return error_reply(res,"Bloco invalido.");
    if(pthread_mutex_trylock(&bx_lock))return error_reply(res,"Console ocupado.");
    const char* error=NULL;
    int created=0;
    char folder[256],path[300],json[160];
    snprintf(folder,sizeof(folder),BX_ROOT "jobs/%s/",id);
    snprintf(path,sizeof(path),"%supload.zip",folder);
    bx_record record;
    const time_t now=time(NULL);
    if(bx_transfer.id[0]&&now>bx_transfer.touched&&difftime(now,bx_transfer.touched)>BX_CHUNK_IDLE)
        clear_transfer();
    if(!model_by_id(model)||bx_state_get(id,&record)){
        error="Operacao ja registrada ou modelo ausente.";goto done;
    }
    if(bx_transfer.id[0]&&(strcmp(id,bx_transfer.id)||strcmp(model,bx_transfer.model)||total!=bx_transfer.total)){
        error="Outro envio em blocos esta aguardando retomada.";goto done;
    }
    if(req->method==WEB_METHOD_GET)goto done;
    if(req->method!=WEB_METHOD_POST||req->content_length<=0||req->content_length>BX_CHUNK_BYTES){
        error="Tamanho do bloco invalido.";goto done;
    }
    if(at!=bx_transfer.offset)goto done;
    if((uint64_t)req->content_length>total-at){
        error="Bloco acima do tamanho declarado.";goto done;
    }
    size_t length=(size_t)req->content_length,got=0;
    unsigned char* buf=malloc(length);
    if(!buf){error="Memoria insuficiente para receber o bloco.";goto done;}
    while(got<length){
        int n=web_body_read(req,buf+got,length-got);
        if(n<=0||(size_t)n>length-got)break;
        got+=(size_t)n;
    }
    if(got!=length){free(buf);error="Bloco incompleto; tente novamente.";goto done;}
    if(!bx_transfer.id[0]){
        if(mkdirs(path)<0){free(buf);error="Falha ao preparar temporarios.";goto done;}
        snprintf(bx_transfer.id,sizeof(bx_transfer.id),"%s",id);
        snprintf(bx_transfer.model,sizeof(bx_transfer.model),"%s",model);
        bx_transfer.total=total;
        created=1;
    }
    int fd=open(path,O_WRONLY|O_NOFOLLOW|(created?(O_CREAT|O_EXCL):0),0600);
    int ok=fd>=0&&lseek(fd,(off_t)at,SEEK_SET)==(off_t)at;
    if(ok){
        size_t written=0;
        while(written<length){
            ssize_t n=write(fd,buf+written,length-written);
            if(n<=0){ok=0;break;}
            written+=(size_t)n;
        }
        if(ok&&fsync(fd))ok=0;
    }
    free(buf);
    if(!ok){
        if(fd<0||ftruncate(fd,(off_t)at)||fsync(fd))clear_transfer();
        error="Falha ao salvar o bloco. Confira o espaco livre.";
    }
    if(fd>=0&&close(fd)&&ok){clear_transfer();ok=0;error="Falha ao fechar o bloco.";}
    if(ok)bx_transfer.offset+=length;
done:
    if(!error&&bx_transfer.id[0])bx_transfer.touched=now;
    snprintf(json,sizeof(json),"{\"ok\":true,\"offset\":%llu}",(unsigned long long)bx_transfer.offset);
    pthread_mutex_unlock(&bx_lock);
    return error?error_reply(res,error):reply(res,json,".json");
}

static int backup_chunk_reply(web_response_t* res,const char* route)
{
    char id[33]={0},path[320],extra,json[128];
    unsigned long long at=0;
    int size_only=!strncmp(route,"backup-size/",12);
    if(size_only){
        if(!bx_id_valid(route+12))return error_reply(res,"Backup invalido.");
        memcpy(id,route+12,sizeof(id));
    }else if(sscanf(route,"backup-part/%32[0-9a-f]/%10llu%c",id,&at,&extra)!=2||!bx_id_valid(id)){
        return error_reply(res,"Bloco de backup invalido.");
    }
    if(!backup_path(path,sizeof(path),id,".zip"))return error_reply(res,"Backup invalido.");
    int fd=open(path,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
    if(fd<0)return error_reply(res,"Backup nao encontrado.");
    struct stat st;
    if(fstat(fd,&st)||!S_ISREG(st.st_mode)||st.st_size<=0||(uint64_t)st.st_size>BX_MAX_INPUT||at>=(uint64_t)st.st_size){
        close(fd);return error_reply(res,"Backup fora dos limites.");
    }
    if(size_only){
        close(fd);
        snprintf(json,sizeof(json),"{\"ok\":true,\"bytes\":%llu}",(unsigned long long)st.st_size);
        return reply(res,json,".json");
    }
    size_t length=(uint64_t)st.st_size-at>BX_CHUNK_BYTES?BX_CHUNK_BYTES:(size_t)((uint64_t)st.st_size-at);
    char* bytes=malloc(length);
    size_t got=0;
    if(bytes&&lseek(fd,(off_t)at,SEEK_SET)==(off_t)at){
        while(got<length){
            ssize_t n=read(fd,bytes+got,length-got);
            if(n<=0)break;
            got+=(size_t)n;
        }
    }
    close(fd);
    if(got!=length){free(bytes);return error_reply(res,"Falha ao ler bloco do backup.");}
    res->data=bytes;res->size=length;strcpy(res->type,".zip");return 1;
}

static int bx_handler(web_request_t* req,web_response_t* res,void* unused)
{
    (void)unused;
    if(!strcmp(req->resource,"/")&&req->method==WEB_METHOD_GET){
        res->data=malloc(bx_world_page_len+1);if(!res->data)return 0;
        memcpy(res->data,bx_world_page,bx_world_page_len);res->data[bx_world_page_len]=0;
        res->size=bx_world_page_len;strcpy(res->type,".html");return 1;
    }
    if(strncmp(req->resource,"/api/",5)||strlen(req->resource)<38||req->resource[37]!='/')return 0;
    char token[33];memcpy(token,req->resource+5,32);token[32]=0;
    if(!bx_id_valid(token))return 0;
    int session=!strcmp(token,bx_key);
    pthread_mutex_lock(&bx_pair_lock);
    int trusted=session||pair_valid(token);
    if(!trusted){pthread_mutex_unlock(&bx_pair_lock);return 0;}
    const char* route=req->resource+38;
    if(req->method==WEB_METHOD_POST&&!strcmp(route,"pair")){
        char created[33],json[128];int ok=session&&pair_create(created);
        pthread_mutex_unlock(&bx_pair_lock);
        if(!ok)return error_reply(res,"Use o codigo atual do PS4 para parear. Limite: 8 dispositivos.");
        snprintf(json,sizeof(json),"{\"ok\":true,\"credential\":\"%s\"}",created);
        return reply(res,json,".json");
    }
    if(req->method==WEB_METHOD_POST&&!strcmp(route,"forget")){
        char path[320];int ok=!session&&pair_path(path,sizeof(path),token)&&unlink(path)==0;
        pthread_mutex_unlock(&bx_pair_lock);
        return ok?reply(res,"{\"ok\":true}",".json"):error_reply(res,"Nao foi possivel revogar este pareamento.");
    }
    if(req->method==WEB_METHOD_POST&&!strcmp(route,"revoke-all")){
        int ok=session&&pair_count(1)==0;pthread_mutex_unlock(&bx_pair_lock);
        return ok?reply(res,"{\"ok\":true}",".json"):error_reply(res,"Use o codigo atual do PS4 para revogar os dispositivos.");
    }
    pthread_mutex_unlock(&bx_pair_lock);
    if(!strncmp(route,"chunk/",6))return chunk_reply(req,res,route);
    if(req->method==WEB_METHOD_POST&&!strncmp(route,"discard/",8)&&bx_id_valid(route+8)){
        if(pthread_mutex_trylock(&bx_lock))return error_reply(res,"Console ocupado.");
        bx_record record;
        int registered=bx_state_get(route+8,&record);
        if(!registered&&!strcmp(route+8,bx_transfer.id))clear_transfer();
        pthread_mutex_unlock(&bx_lock);
        return registered?error_reply(res,"A gravacao ja tem registro. Consulte o historico."):reply(res,"{\"ok\":true}",".json");
    }
    if(req->method==WEB_METHOD_GET){
        if(!strcmp(route,"info")){
            int fw=get_firmware_version();char firmware[32]="desconhecido",json[512];
            if(fw>=0)snprintf(firmware,sizeof(firmware),"%x.%02x",fw>>8,fw&255);
            snprintf(json,sizeof(json),"{\"ok\":true,\"version\":\"0.8.0\",\"firmware\":\"%s\",\"titleId\":\"CUSA00265\",\"inputLimit\":%llu,\"expandedLimit\":%llu,\"consoleTest\":\"pending\",\"pairingSession\":%s,\"templateLimit\":%llu,\"chunkBytes\":1048576}",firmware,(unsigned long long)BX_MAX_INPUT,(unsigned long long)BX_MAX_BYTES,session?"true":"false",(unsigned long long)BX_MAX_TEMPLATE);
            return reply(res,json,".json");
        }
        if(!strcmp(route,"fscheck")){
            if(pthread_mutex_trylock(&bx_lock))return error_reply(res,"Console ocupado.");
            int ret=fscheck_reply(res);pthread_mutex_unlock(&bx_lock);return ret;
        }
        if(!strcmp(route,"history"))return history_reply(res);
        if(!strcmp(route,"backups"))return backups_reply(res);
        if(!strncmp(route,"backup-size/",12)||!strncmp(route,"backup-part/",12))return backup_chunk_reply(res,route);
        if(!strncmp(route,"job/",4)&&bx_id_valid(route+4)){
            bx_record r;if(bx_state_get(route+4,&r))return record_reply(res,&r);
            return reply(res,"{\"ok\":true,\"found\":false}",".json");
        }
        if(!strncmp(route,"backupfile/",11)&&bx_id_valid(route+11)){
            char path[320];if(!backup_path(path,sizeof(path),route+11,".zip")||!regular_file(path))return error_reply(res,"Backup nao encontrado.");
            res->data=strdup(path);return res->data!=NULL;
        }
    }
    if(!strcmp(route,"worlds")&&req->method==WEB_METHOD_GET){
        if(pthread_mutex_trylock(&bx_lock))return error_reply(res,"Console ocupado. Aguarde a importacao.");
        int ret=worlds_reply(res);pthread_mutex_unlock(&bx_lock);return ret;
    }
    char op[16]={0},model_id[32]={0},id[33]={0},extra;
    int parts=sscanf(route,"%15[^/]/%31[^/]/%32[0-9a-f]%c",op,model_id,id,&extra);
    if(parts<2||parts==4)return error_reply(res,"Operacao invalida.");
    int staged=!strcmp(op,"commit");
    int is_import=(!strcmp(op,"import")||staged)&&req->method==WEB_METHOD_POST&&parts==3&&bx_id_valid(id);
    int is_backup=!strcmp(op,"backup")&&req->method==WEB_METHOD_POST&&parts==3&&bx_id_valid(id);
    int is_template=!strcmp(op,"template")&&req->method==WEB_METHOD_GET&&parts==2&&!strchr(strchr(route,'/')+1,'/');
    if(!is_import&&!is_backup&&!is_template)return error_reply(res,"Operacao invalida.");
    if(is_import){bx_record r;if(bx_state_get(id,&r)){
        if(strcmp(r.model,model_id))return error_reply(res,"Identificador ja usado com outro modelo.");
        return record_reply(res,&r);
    }}
    if(pthread_mutex_trylock(&bx_lock))return error_reply(res,"Console ocupado. Consulte o progresso antes de tentar novamente.");
    int answer=0;save_entry_t* model=model_by_id(model_id);
    if(!model){answer=error_reply(res,"Mundo modelo nao encontrado. Atualize a lista.");goto unlock;}
    if(is_backup){
        if(create_backup(model,id)){char json[160];snprintf(json,sizeof(json),"{\"ok\":true,\"backupId\":\"%s\"}",id);answer=reply(res,json,".json");}
        else answer=error_reply(res,"Falha no backup. Limites: 256 MiB compactados e 512 MiB expandidos.");
        goto unlock;
    }
    if(is_import){
        int same=!strcmp(id,bx_transfer.id);
        if((staged&&(!same||strcmp(model_id,bx_transfer.model)||bx_transfer.offset!=bx_transfer.total))
            ||(!staged&&same)){
            answer=error_reply(res,"Envio em blocos nao confirmado.");goto unlock;
        }
    }
    char nonce[33],job[256],upload[300],stage[300],modelzip[300];
    if(is_import){int start=bx_state_begin(id,model_id);if(start!=1){bx_record r;answer=start==2&&bx_state_get(id,&r)?record_reply(res,&r):error_reply(res,"Nao foi possivel registrar a operacao.");goto unlock;}snprintf(nonce,sizeof(nonce),"%s",id);}
    else if(!random_hex(nonce,16)){answer=error_reply(res,"Falha ao criar uma sessao segura.");goto unlock;}
    snprintf(job,sizeof(job),BX_ROOT "jobs/%s/",nonce);snprintf(upload,sizeof(upload),"%supload.zip",job);
    snprintf(stage,sizeof(stage),"%sfiles/",job);snprintf(modelzip,sizeof(modelzip),"%smodel.zip",job);
    if(mkdirs(stage)<0){answer=is_import?import_error(res,id,"Falha ao criar a pasta de trabalho."):error_reply(res,"Falha na pasta de trabalho.");goto cleanup;}
    if(is_template){
        bx_layout layout;const char* err=template_zip(model,modelzip,&layout);
        if(!err){
            FILE* f=fopen(modelzip,"rb");
            if(f){
                long n=-1;if(!fseek(f,0,SEEK_END))n=ftell(f);
                if(n>0&&(uint64_t)n<=BX_MAX_TEMPLATE&&!fseek(f,0,SEEK_SET)){
                    res->data=malloc((size_t)n);
                    if(res->data&&fread(res->data,1,(size_t)n,f)==(size_t)n){res->size=n;strcpy(res->type,".zip");answer=1;}
                    else{free(res->data);res->data=NULL;err="MODELO_ENVIO: falha de memoria ou leitura do ZIP.";}
                }else err="MODELO_LIMITE: ZIP do modelo vazio ou acima de 32 MiB.";
                fclose(f);
            }else err="MODELO_ENVIO: nao foi possivel abrir o ZIP temporario.";
        }
        if(!answer)answer=error_reply(res,err?err:"MODELO_ENVIO: falha inesperada.");
        goto cleanup;
    }
    uint64_t total=0;
    uint64_t received=staged?bx_transfer.total:req->content_length>0?(uint64_t)req->content_length:0;
    if(!bx_state_update(BX_RECEIVING,0,received,NULL,NULL)||(!staged&&!receive_zip(req,upload))){
        answer=import_error(res,id,"Envio incompleto ou limite de tamanho excedido.");goto cleanup;
    }
    if(!bx_state_update(BX_VALIDATING,0,0,NULL,NULL)||!extract_checked(upload,stage,&total,1)){
        answer=import_error(res,id,"Pacote corrompido ou estrutura ZIP invalida.");goto cleanup;
    }
    if(!bx_state_update(BX_PREPARING,0,total,NULL,NULL)){
        answer=import_error(res,id,"Falha ao registrar preparacao do modelo.");goto cleanup;
    }
    bx_layout layout;const char* template_error=template_zip(model,modelzip,&layout);
    if(template_error){answer=import_error(res,id,template_error);goto cleanup;}
    /* Keep the imported world separate from the normalized metadata archive. */
    char modelstage[512],model_level[512],meta_src[512],meta_dst[512];
    uint64_t model_size=0;
    int header_ok=layout_join(modelstage,sizeof(modelstage),job,"model/")
        &&layout_join(model_level,sizeof(model_level),modelstage,"level.dat")
        &&layout_join(meta_src,sizeof(meta_src),modelstage,"sce_sys/")
        &&layout_join(meta_dst,sizeof(meta_dst),stage,"sce_sys/")
        &&mkdirs(modelstage)>=0&&extract_checked(modelzip,modelstage,&model_size,0)
        &&mkdirs(meta_dst)>=0&&copy_tree(meta_src,meta_dst,0,0);
    unsigned actual_files=0;total=0;
    if(header_ok)header_ok=tree_size(stage,0,&total,&actual_files);
    if(!header_ok){answer=import_error(res,id,"MODELO_PREPARACAO: falha ao copiar ou medir metadados locais.");goto cleanup;}
    if(!validate_world(stage,model_level)){answer=import_error(res,id,"MAPA_VALIDACAO: cabecalho Bedrock ou manifesto invalido; confira a versao.");goto cleanup;}
    char new_id[64];
    if(!install_new(stage,total,model,&layout,new_id,sizeof(new_id))){answer=import_error(res,id,"Falha ao criar, verificar ou desmontar o novo save. Confira o historico antes de repetir.");goto cleanup;}
    if(!bx_state_update(BX_COMPLETE,total,total,NULL,new_id)){
        answer=import_error(res,id,"O save pode ter sido gravado, mas o registro falhou. Confira o Minecraft.");goto cleanup;
    }
    bx_record complete;answer=bx_state_get(id,&complete)?record_reply(res,&complete):error_reply(res,"Falha ao confirmar o resultado.");
cleanup:
    if(staged)memset(&bx_transfer,0,sizeof(bx_transfer));
    remove_job(job,0);rmdir(job);
unlock:
    pthread_mutex_unlock(&bx_lock);return answer;
}
static void clean_interrupted_staging(void)
{
    DIR* d=opendir(BX_ROOT "jobs/");if(!d)return;
    struct dirent* e;while((e=readdir(d))){
        size_t n=strlen(e->d_name);if(n!=16&&n!=32)continue;
        int valid=1;for(size_t i=0;i<n;i++)if(!isxdigit((unsigned char)e->d_name[i]))valid=0;
        if(!valid)continue;char path[320];snprintf(path,sizeof(path),BX_ROOT "jobs/%s",e->d_name);
        struct stat st;if(bx_file_stat(path,&st)||!S_ISDIR(st.st_mode))continue;
        strlcat(path,"/",sizeof(path));remove_job(path,0);rmdir(path);
    }closedir(d);
}
void bx_world_open(list_t* saves)
{
    bx_owned_list=NULL;index_models(saves);
    if(mkdirs(BX_ROOT "history/")<0||mkdirs(BX_ROOT "backups/")<0||!bx_state_init(BX_ROOT "history/")){
        show_message("BX World Bridge: nao foi possivel iniciar o registro das operacoes.");return;
    }
    snprintf(bx_pair_dir,sizeof(bx_pair_dir),BX_ROOT "pairs/%08x/",(unsigned)apollo_config.user_id);
    if(mkdirs(bx_pair_dir)<0){bx_pair_dir[0]=0;}
    clean_interrupted_staging();
    if(!random_hex(bx_key,16)){show_message("BX World Bridge: falha ao obter aleatoriedade do sistema.");return;}
    OrbisNetCtlInfo info;memset(&info,0,sizeof(info));sceNetCtlGetInfo(ORBIS_NET_CTL_INFO_IP_ADDRESS,&info);
    if(!web_server_start(BX_PORT,bx_handler,NULL)){show_message("BX World Bridge: falha ao iniciar a conexao local.");return;}
    show_message("BX World Bridge 0.8.0 - experimental\n\nNo celular, abra:\nhttp://%s:%d\n\nCodigo: %s\n\nPareie somente dispositivos de confianca.\nMantenha esta tela aberta durante a transferencia.\nPressione OK somente para encerrar.",info.ip_address,BX_PORT,bx_key);
    web_server_stop();memset(bx_key,0,sizeof(bx_key));
    if(bx_owned_list){UnloadGameList(bx_owned_list);bx_owned_list=NULL;}
}

