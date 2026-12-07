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
#include "bx_world_page.h"

#define BX_TITLE "CUSA00265"
#define BX_PORT 8087
#define BX_ROOT "/data/bx-world/"
#define BX_MAX_BYTES (128ULL*1024*1024)
#define BX_MAX_ZIP (BX_MAX_BYTES+4*1024*1024)
#define BX_MAX_FILES 12000
static pthread_mutex_t bx_lock=PTHREAD_MUTEX_INITIALIZER;
static save_entry_t* bx_models[512];
static size_t bx_count;
static char bx_key[33];

static int reply(web_response_t* r,const char* text,const char* type)
{r->data=strdup(text);r->size=strlen(text);snprintf(r->type,sizeof(r->type),"%s",type);return r->data!=NULL;}
static int error_reply(web_response_t* r,const char* message)
{char b[512];snprintf(b,sizeof(b),"{\"ok\":false,\"error\":\"%s\"}",message);return reply(r,b,".json");}
static void json_escape(char* out,size_t cap,const char* s)
{size_t p=0;for(;s&&*s&&p+7<cap;s++){unsigned char c=*s;if(c=='"'||c=='\\'){out[p++]='\\';out[p++]=c;}else if(c<32){out[p++]=' ';}else out[p++]=c;}out[p]=0;}
static int random_hex(char* out,size_t bytes)
{unsigned char b[32];if(bytes>sizeof(b))return 0;int fd=open("/dev/urandom",O_RDONLY);if(fd<0)return 0;size_t got=0;while(got<bytes){ssize_t n=read(fd,b+got,bytes-got);if(n<=0){close(fd);return 0;}got+=n;}close(fd);for(size_t i=0;i<bytes;i++)snprintf(out+i*2,3,"%02x",b[i]);return 1;}
static int regular_file(const char* p)
{struct stat s;return lstat(p,&s)==0&&S_ISREG(s.st_mode);}
static int write_all(FILE* f,const void* data,size_t n)
{return fwrite(data,1,n,f)==n;}
static int copy_checked(const char* src,const char* dst)
{unsigned char b[65536];FILE* in=fopen(src,"rb");if(!in)return 0;if(mkdirs(dst)<0){fclose(in);return 0;}FILE* out=fopen(dst,"wb");if(!out){fclose(in);return 0;}size_t n;int ok=1;while((n=fread(b,1,sizeof(b),in)))if(!write_all(out,b,n)){ok=0;break;}if(ferror(in)||fflush(out)||fsync(fileno(out)))ok=0;if(fclose(out))ok=0;fclose(in);return ok;}

/* Both ZIP directions reject symlinks; no traversal reaches the filesystem. */
static int safe_rel(const char* p)
{if(!p||!*p||*p=='/'||strlen(p)>180)return 0;const char* seg=p;for(const unsigned char* q=(const unsigned char*)p;;q++){if(*q=='\\'||*q==':'||(*q&&*q<32))return 0;if(*q=='/'||!*q){size_t n=(const char*)q-seg;if((n==1&&seg[0]=='.')||(n==2&&seg[0]=='.'&&seg[1]=='.')||(!n&&*q))return 0;seg=(const char*)q+1;if(!*q)break;}}return 1;}
static int add_tree(zip_t* z,const char* base,const char* rel,unsigned depth)
{if(depth>32)return 0;char path[512];if(snprintf(path,sizeof(path),"%s%s",base,rel)>=(int)sizeof(path))return 0;struct stat s;if(lstat(path,&s))return 0;if(S_ISREG(s.st_mode)){zip_source_t* source=zip_source_file(z,path,0,0);if(!source)return 0;zip_int64_t i=zip_file_add(z,rel,source,ZIP_FL_ENC_UTF_8);if(i<0){zip_source_free(source);return 0;}return zip_set_file_compression(z,i,ZIP_CM_STORE,0)==0;}if(!S_ISDIR(s.st_mode))return 0;DIR* d=opendir(path);if(!d)return 0;struct dirent* e;int ok=1;while(ok&&(e=readdir(d))){if(!strcmp(e->d_name,".")||!strcmp(e->d_name,".."))continue;char child[256];int n=snprintf(child,sizeof(child),"%s%s%s",rel,*rel?"/":"",e->d_name);if(n<0||n>=(int)sizeof(child)||!safe_rel(child)||!add_tree(z,base,child,depth+1))ok=0;}closedir(d);return ok;}

static int template_zip(save_entry_t* model,const char* dst)
{char mount[ORBIS_SAVE_DATA_DIRNAME_DATA_MAXSIZE],base[256];if(!orbis_SaveMount(model,ORBIS_SAVE_DATA_MOUNT_MODE_RDONLY,mount))return 0;snprintf(base,sizeof(base),APOLLO_SANDBOX_PATH,mount);zip_t* z=zip_open(dst,ZIP_CREATE|ZIP_TRUNCATE,NULL);int ok=z&&add_tree(z,base,"level.dat",0)&&add_tree(z,base,"sce_sys",0);if(z){if(ok)ok=zip_close(z)==0;else zip_discard(z);}if(!orbis_SaveUmount(mount))ok=0;return ok;}

static int receive_zip(web_request_t* req,const char* path)
{if(req->content_length<=0||(uint64_t)req->content_length>BX_MAX_ZIP)return 0;FILE* f=fopen(path,"wb");if(!f)return 0;unsigned char b[65536];uint64_t got=0;int n,ok=1;while((n=web_body_read(req,b,sizeof(b)))>0){got+=n;if(got>BX_MAX_ZIP||!write_all(f,b,n)){ok=0;break;}}if(n<0||got!=(uint64_t)req->content_length||fflush(f)||fsync(fileno(f)))ok=0;if(fclose(f))ok=0;return ok;}

/* Flat archive: level.dat, db/, packs and sce_sys/. No outer export folders. */
static int extract_checked(const char* zip_path,const char* dest,uint64_t* expanded)
{zip_t* z=zip_open(zip_path,ZIP_RDONLY|ZIP_CHECKCONS,NULL);if(!z)return 0;zip_int64_t count=zip_get_num_entries(z,0);int ok=count>0&&count<=BX_MAX_FILES;uint64_t total=0;unsigned char buf[65536];
 for(zip_uint64_t i=0;ok&&i<(zip_uint64_t)count;i++){
  zip_stat_t st;zip_stat_init(&st);if(zip_stat_index(z,i,0,&st)||!safe_rel(st.name)||st.encryption_method!=ZIP_EM_NONE||(st.comp_method!=ZIP_CM_STORE&&st.comp_method!=ZIP_CM_DEFLATE)||st.size>BX_MAX_BYTES){ok=0;break;}
  total+=st.size;if(total>BX_MAX_BYTES){ok=0;break;}zip_uint8_t os;zip_uint32_t attr;if(zip_file_get_external_attributes(z,i,0,&os,&attr)==0&&os==ZIP_OPSYS_UNIX&&((attr>>16)&0170000)==0120000){ok=0;break;}
  for(zip_uint64_t j=0;j<i;j++)if(!strcmp(st.name,zip_get_name(z,j,0))){ok=0;break;}if(!ok)break;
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

static int copy_tree(const char* src,const char* dst,unsigned depth)
{if(depth>32)return 0;DIR* d=opendir(src);if(!d)return 0;struct dirent* e;int ok=1;while(ok&&(e=readdir(d))){if(!strcmp(e->d_name,".")||!strcmp(e->d_name,".."))continue;char a[512],b[512];if(snprintf(a,sizeof(a),"%s%s",src,e->d_name)>=(int)sizeof(a)||snprintf(b,sizeof(b),"%s%s",dst,e->d_name)>=(int)sizeof(b)){ok=0;break;}struct stat st;if(lstat(a,&st))ok=0;else if(S_ISREG(st.st_mode))ok=copy_checked(a,b);else if(S_ISDIR(st.st_mode)){strlcat(a,"/",sizeof(a));strlcat(b,"/",sizeof(b));ok=mkdirs(b)>=0&&copy_tree(a,b,depth+1);}else ok=0;}closedir(d);return ok;}
static void remove_job(const char* root,unsigned depth)
{if(depth>32||strncmp(root,BX_ROOT "jobs/",strlen(BX_ROOT "jobs/")))return;DIR* d=opendir(root);if(!d)return;struct dirent* e;while((e=readdir(d))){if(!strcmp(e->d_name,".")||!strcmp(e->d_name,".."))continue;char p[512];if(snprintf(p,sizeof(p),"%s%s",root,e->d_name)>=(int)sizeof(p))continue;struct stat s;if(lstat(p,&s))continue;if(S_ISDIR(s.st_mode)){strlcat(p,"/",sizeof(p));remove_job(p,depth+1);rmdir(p);}else unlink(p);}closedir(d);}

static int install_new(const char* stage,uint64_t total,save_entry_t* model,char* id,size_t id_size)
{char random[17],key[256],mount[ORBIS_SAVE_DATA_DIRNAME_DATA_MAXSIZE],target[256],path[512];if(!random_hex(random,5))return 0;
 snprintf(id,id_size,"BedrockWorld%s%s",random,strrchr(model->dir_name,'@'));
 snprintf(key,sizeof(key),SAVES_PATH_HDD "%s/%s.bin",apollo_config.user_id,BX_TITLE,id);if(access(key,F_OK)==0)return 0;
 save_entry_t save={0};save.title_id=BX_TITLE;save.dir_name=id;save.blocks=(uint32_t)((total+32*1024*1024+BX_MAX_FILES*4096ULL+32767)/32768);save.flags=SAVE_FLAG_PS4|SAVE_FLAG_HDD;save.type=FILE_TYPE_PS4;
 snprintf(path,sizeof(path),"%ssce_sys/param.sfo",stage);if(!patch_metadata(path,id,save.blocks))return 0;
 if(!orbis_SaveMount(&save,ORBIS_SAVE_DATA_MOUNT_MODE_RDWR|ORBIS_SAVE_DATA_MOUNT_MODE_CREATE2|ORBIS_SAVE_DATA_MOUNT_MODE_COPY_ICON,mount))return 0;
 snprintf(target,sizeof(target),APOLLO_SANDBOX_PATH,mount);int ok=copy_tree(stage,target,0);
 snprintf(path,sizeof(path),"%ssce_sys/param.sfo",target);sfo_patch_t patch={.user_id=apollo_config.user_id,.account_id=apollo_config.account_id,.psid=(uint8_t*)apollo_config.psid,.directory=id};if(ok)ok=patch_sfo(path,&patch)>=0;
 char name[256]="Mundo BX";snprintf(path,sizeof(path),"%slevelname.txt",target);FILE* f=fopen(path,"rb");if(f){size_t n=fread(name,1,sizeof(name)-1,f);name[n]=0;fclose(f);for(char* p=name;*p;p++)if((unsigned char)*p<32)*p=' ';}
 if(ok)ok=orbis_UpdateSaveParams(&save,"Minecraft",name,"Importado pelo BX World Bridge",0);
 if(ok){char icon_src[512],icon_dst[512];snprintf(icon_src,sizeof(icon_src),"%ssce_sys/icon0.png",target);snprintf(icon_dst,sizeof(icon_dst),SAVE_ICON_PATH_HDD "%s/%s_icon0.png",apollo_config.user_id,BX_TITLE,id);if(regular_file(icon_src))ok=copy_checked(icon_src,icon_dst);}
 if(!orbis_SaveUmount(mount))ok=0;
 /* On a failed new import, remove only the newly generated identity. */
 if(!ok)orbis_SaveDelete(&save);
 return ok;}

static int bx_handler(web_request_t* req,web_response_t* res,void* unused)
{(void)unused;if(!strcmp(req->resource,"/")&&req->method==WEB_METHOD_GET){res->data=malloc(bx_world_page_len+1);if(!res->data)return 0;memcpy(res->data,bx_world_page,bx_world_page_len);res->data[bx_world_page_len]=0;res->size=bx_world_page_len;strcpy(res->type,".html");return 1;}
 char prefix[64];snprintf(prefix,sizeof(prefix),"/api/%s/",bx_key);if(strncmp(req->resource,prefix,strlen(prefix)))return 0;const char* route=req->resource+strlen(prefix);
 if(!strcmp(route,"worlds")&&req->method==WEB_METHOD_GET){char* b=calloc(1,1024*1024);if(!b)return 0;size_t p=snprintf(b,1024*1024,"{\"ok\":true,\"version\":\"0.2.0\",\"worlds\":[");for(size_t i=0;i<bx_count;i++){char name[1024],sid[256];json_escape(name,sizeof(name),bx_models[i]->name);json_escape(sid,sizeof(sid),bx_models[i]->dir_name);p+=snprintf(b+p,1024*1024-p,"%s{\"id\":%zu,\"name\":\"%s\",\"saveId\":\"%s\"}",i?",":"",i,name,sid);}snprintf(b+p,1024*1024-p,"]}");res->data=b;res->size=strlen(b);strcpy(res->type,".json");return 1;}
 char operation[16],tail;unsigned index;if(sscanf(route,"%15[^/]/%u%c",operation,&index,&tail)!=2||index>=bx_count)return error_reply(res,"Modelo de mundo invalido.");
 if(pthread_mutex_trylock(&bx_lock))return error_reply(res,"O console esta processando outro mapa. Aguarde.");
 int answer=0;char nonce[17],job[256],upload[300],stage[300],modelzip[300];if(!random_hex(nonce,8)){answer=error_reply(res,"Nao foi possivel gerar uma sessao segura.");goto unlock;}
 snprintf(job,sizeof(job),BX_ROOT "jobs/%s/",nonce);snprintf(upload,sizeof(upload),"%supload.zip",job);snprintf(stage,sizeof(stage),"%sfiles/",job);snprintf(modelzip,sizeof(modelzip),"%smodel.zip",job);if(mkdirs(stage)<0){answer=error_reply(res,"Nao foi possivel criar a pasta de trabalho.");goto cleanup;}
 if(!strcmp(operation,"template")&&req->method==WEB_METHOD_GET){if(template_zip(bx_models[index],modelzip)){/* Send bytes from memory so job files can be removed before returning. */FILE* f=fopen(modelzip,"rb");if(f){fseek(f,0,SEEK_END);long n=ftell(f);rewind(f);if(n>0&&n<4*1024*1024){res->data=malloc(n);if(res->data&&fread(res->data,1,n,f)==(size_t)n){res->size=n;strcpy(res->type,".zip");answer=1;}else{free(res->data);res->data=NULL;}}fclose(f);}}if(!answer)answer=error_reply(res,"Falha ao ler os metadados do mundo modelo.");goto cleanup;}
 if(!strcmp(operation,"import")&&req->method==WEB_METHOD_POST){uint64_t total=0;
  if(!receive_zip(req,upload)||!extract_checked(upload,stage,&total)){answer=error_reply(res,"O pacote esta incompleto, corrompido ou excede os limites.");goto cleanup;}
  char file[512];snprintf(file,sizeof(file),"%slevel.dat",stage);if(!regular_file(file)){answer=error_reply(res,"O pacote nao contem level.dat.");goto cleanup;}snprintf(file,sizeof(file),"%sdb/CURRENT",stage);if(!regular_file(file)){answer=error_reply(res,"O pacote nao contem um banco Bedrock reconhecido.");goto cleanup;}
  /* Ignore submitted Sony metadata: obtain it again from the selected local save. */
  if(!template_zip(bx_models[index],modelzip)){answer=error_reply(res,"Nao foi possivel reler o modelo local.");goto cleanup;}
  zip_t* mz=zip_open(modelzip,ZIP_RDONLY,NULL);if(!mz){answer=error_reply(res,"Falha ao conferir os metadados locais.");goto cleanup;}zip_close(mz);
  /* Extracting the local model replaces level.dat, so preserve the mobile metadata. */
  char levelcopy[512];snprintf(levelcopy,sizeof(levelcopy),"%smobile-level.dat",job);snprintf(file,sizeof(file),"%slevel.dat",stage);if(!copy_checked(file,levelcopy)){answer=error_reply(res,"Falha ao preservar level.dat.");goto cleanup;}
  uint64_t unused_size;if(!extract_checked(modelzip,stage,&unused_size)||!copy_checked(levelcopy,file)){answer=error_reply(res,"Falha ao preparar os metadados do console.");goto cleanup;}
  char new_id[64];if(!install_new(stage,total,bx_models[index],new_id,sizeof(new_id))){answer=error_reply(res,"O PS4 nao confirmou a criacao do save. Consulte o registro do aplicativo.");goto cleanup;}
  char json[256];snprintf(json,sizeof(json),"{\"ok\":true,\"installed\":true,\"saveId\":\"%s\",\"note\":\"Gravacao concluida; abra o Minecraft para testar o mapa.\"}",new_id);answer=reply(res,json,".json");goto cleanup;
 }
 answer=error_reply(res,"Operacao nao reconhecida.");
cleanup:remove_job(job,0);rmdir(job);
unlock:pthread_mutex_unlock(&bx_lock);return answer;}

void bx_world_open(list_t* saves)
{bx_count=0;list_node_t* node;save_entry_t* item;
 if(saves)for(node=list_head(saves);(item=list_get(node));node=list_next(node))if(bx_count<512&&item->type==FILE_TYPE_PS4&&(item->flags&SAVE_FLAG_HDD)&&item->title_id&&item->dir_name&&!strcmp(item->title_id,BX_TITLE)&&!strncmp(item->dir_name,"BedrockWorld",12)&&strrchr(item->dir_name,'@')&&strlen(item->dir_name)<32)bx_models[bx_count++]=item;
 if(!random_hex(bx_key,16)){show_message("BX World Bridge: falha ao obter aleatoriedade do sistema.");return;}
 OrbisNetCtlInfo info;memset(&info,0,sizeof(info));sceNetCtlGetInfo(ORBIS_NET_CTL_INFO_IP_ADDRESS,&info);
 if(!web_server_start(BX_PORT,bx_handler,NULL)){show_message("BX World Bridge: nao foi possivel iniciar a conexao local.");return;}
 show_message("BX World Bridge 0.2 - experimental\n\nNo celular, abra:\nhttp://%s:%d\n\nCodigo: %s\n\nMantenha esta tela aberta durante a transferencia.\nPressione OK somente para encerrar.",info.ip_address,BX_PORT,bx_key);
 web_server_stop();memset(bx_key,0,sizeof(bx_key));}
