"""Exercise the real native path/SFO helpers, independent of the PS4 SDK."""
from pathlib import Path
import os,subprocess,tempfile,struct,random
root=Path(__file__).resolve().parents[1]
source=(root/'native/bx_world.c').read_text()
path_code=source[source.index('static int safe_rel('):source.index('static int add_tree(')]
psf_code=source[source.index('static uint16_t le16('):source.index('static int copy_tree(')]
host='''#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <unistd.h>
#define BX_TITLE "CUSA00265"
static int write_all(FILE* f,const void* p,size_t n){return fwrite(p,1,n,f)==n;}
'''+path_code+psf_code+'''
int main(int argc,char** argv){
if(argc==3 && !strcmp(argv[1],"path"))return safe_rel(argv[2])?0:2;
if(argc==3 && !strcmp(argv[1],"patch"))return patch_metadata(argv[2],"BedrockWorld0123456789@P1",8192)?0:2;
return 3;}
'''
def sfo(title='CUSA00265'):
    values={'TITLE_ID':title,'SAVEDATA_DIRECTORY':'BedrockWorldabcdefghij@P1','SUBTITLE':'Original','SAVEDATA_BLOCKS':1024}
    keys=bytearray();data=bytearray();entries=bytearray()
    for key,value in values.items():
        raw=struct.pack('<I',value) if isinstance(value,int) else value.encode()+b'\0'
        cap=4 if isinstance(value,int) else 128
        entries+=struct.pack('<HHIII',len(keys),0x404 if isinstance(value,int) else 0x204,len(raw),cap,len(data))
        keys+=key.encode()+b'\0';data+=raw+b'\0'*(cap-len(raw))
    return b'\0PSF'+struct.pack('<4I',0x101,20+len(entries),20+len(entries)+len(keys),len(values))+entries+keys+data
def parse(data):
    _,kt,dt,n=struct.unpack_from('<4I',data,4);result={}
    for i in range(n):
        ko,fmt,ln,cap,do=struct.unpack_from('<HHIII',data,20+i*16)
        key=data[kt+ko:data.index(0,kt+ko)].decode()
        raw=data[dt+do:dt+do+ln]
        result[key]=struct.unpack('<I',raw)[0] if fmt==0x404 else raw.rstrip(b'\0').decode()
    return result
with tempfile.TemporaryDirectory(prefix='bx-native-') as td:
    tmp=Path(td);(tmp/'host.c').write_text(host);binary=tmp/'native-helpers'
    subprocess.run(['clang','-Wall','-Wextra','-Werror','-fsanitize=address,undefined',str(tmp/'host.c'),'-o',str(binary)],check=True)
    tests=0
    for path,valid in [('level.dat',True),('db/000001.ldb',True),('behavior_packs/test/manifest.json',True),('sce_sys/',True),('../bad',False),('/user/home',False),('a/../b',False),('a//b',False),('a\\b',False),('a:b',False),('',False),('./a',False)]:
        r=subprocess.run([str(binary),'path',path],capture_output=True);assert r.returncode==(0 if valid else 2),(path,r.stderr);tests+=1
    target=tmp/'param.sfo';original=sfo();target.write_bytes(original)
    subprocess.run([str(binary),'patch',str(target)],check=True)
    result=parse(target.read_bytes());before=parse(original)
    assert result['SAVEDATA_DIRECTORY']=='BedrockWorld0123456789@P1'
    assert result['SAVEDATA_BLOCKS']==8192
    assert result['SUBTITLE']==before['SUBTITLE'] and result['TITLE_ID']==before['TITLE_ID'];tests+=3
    target.write_bytes(sfo('CUSA00744'));r=subprocess.run([str(binary),'patch',str(target)],capture_output=True);assert r.returncode==2;tests+=1
    rng=random.Random(4321)
    malformed=[original[:i] for i in range(0,len(original),7)]
    for _ in range(80):
        b=bytearray(original)
        for _ in range(4):b[rng.randrange(len(b))]=rng.randrange(256)
        malformed.append(bytes(b))
    for data in malformed:
        target.write_bytes(data);r=subprocess.run([str(binary),'patch',str(target)],capture_output=True)
        assert r.returncode in (0,2),r.stderr.decode();tests+=1
    print(f'{tests} native helper checks passed with AddressSanitizer/UBSan; PS4 APIs not executed.')

# Exercise the actual persistent-credential helpers on a host filesystem.
pair_code=source[source.index('static int pair_path('):source.index('static int write_all(')]
random_code=source[source.index('static int random_hex('):source.index('/* Each trusted browser')]
pair_host='''#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <unistd.h>
#include <fcntl.h>
#include <dirent.h>
#include <sys/stat.h>
#define BX_MAX_PAIRS 8
static char bx_pair_dir[256];
static int bx_id_valid(const char* p){return strlen(p)==32&&strspn(p,"0123456789abcdef")==32;}
#include "bx_fs.h"
'''+random_code+pair_code+'''
int main(int argc,char** argv){
 if(argc!=2)return 1;
 snprintf(bx_pair_dir,sizeof(bx_pair_dir),"%s/",argv[1]);
 char token[33],first[33],path[320];
 if(pair_count(0)!=0||pair_valid("../escape"))return 2;
 for(int i=0;i<BX_MAX_PAIRS;i++){
   if(!pair_create(token)||!pair_valid(token))return 3;
   if(i==0)strcpy(first,token);
 }
 if(pair_count(0)!=BX_MAX_PAIRS||pair_create(token))return 4;
 if(!pair_path(path,sizeof(path),first)||unlink(path)||pair_valid(first))return 5;
 if(!pair_create(token)||pair_count(0)!=BX_MAX_PAIRS)return 6;
 if(pair_count(1)!=0||pair_count(0)!=0||pair_valid(token))return 7;
 return 0;
}
'''
with tempfile.TemporaryDirectory(prefix='bx-pair-') as td:
    tmp=Path(td);(tmp/'pair.c').write_text(pair_host);binary=tmp/'pair-test';directory=tmp/'pairs';directory.mkdir()
    subprocess.run(['clang','-Wall','-Wextra','-Werror','-fsanitize=address,undefined','-DBX_TEST_NO_LSTAT','-I'+str(root/'native'),str(tmp/'pair.c'),'-o',str(binary)],check=True)
    subprocess.run([str(binary),str(directory)],check=True)
    print('Native pairing storage, admission limit, path validation and revocation passed; PS4 transport not executed.')

# Real native directory scanner: flat, nested, validated fallback, ambiguity and symlink rejection.
layout_code=source[source.index('typedef struct {\n    char root[181]'):source.index('/* The archive is normalized')]
regular_code=source[source.index('static int regular_file('):source.index('/* Each trusted browser')]
layout_host='''#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <errno.h>
#include <dirent.h>
#include <sys/stat.h>
#include "bx_fs.h"
'''+regular_code+path_code+layout_code+'''
int main(int argc,char** argv){
 if(argc!=2)return 3;
 bx_layout r;if(!layout_find(argv[1],&r))return 2;
 puts(r.level);return 0;
}
'''
with tempfile.TemporaryDirectory(prefix='bx-layout-') as td:
    tmp=Path(td);(tmp/'layout.c').write_text(layout_host);binary=tmp/'layout-test'
    subprocess.run(['clang','-Wall','-Wextra','-Werror','-fsanitize=address,undefined','-DBX_TEST_NO_LSTAT','-I'+str(root/'native'),str(tmp/'layout.c'),'-o',str(binary)],check=True)
    import shutil
    base=tmp/'save';base.mkdir()
    # Minimal structurally valid Bedrock header and root compound.
    payload=bytes.fromhex('0a000000');level=struct.pack('<II',10,len(payload))+payload
    def create(rel='',old=False):
        p=base/rel;(p/'db').mkdir(parents=True,exist_ok=True);(p/'db/CURRENT').write_text('MANIFEST-000001\n')
        (p/('level.dat_old' if old else 'level.dat')).write_bytes(level)
    checks=0
    def check_layout(expected=None):
        global checks
        checks+=1
        r=subprocess.run([str(binary),str(base)+'/'],capture_output=True,text=True)
        assert r.returncode==(0 if expected is not None else 2),(r.returncode,r.stderr)
        if expected is not None:assert r.stdout.strip()==expected,r.stdout
    def reset():
        shutil.rmtree(base);base.mkdir()
    check_layout();create();check_layout('level.dat');reset()
    create('worlds/slot');check_layout('worlds/slot/level.dat');reset()
    create('world',True);(base/'world/level.dat').write_bytes(b'bad');check_layout('world/level.dat_old');reset()
    create('a');create('b');check_layout();reset()
    outside=tmp/'outside';(outside/'db').mkdir(parents=True);(outside/'db/CURRENT').write_text('x');(outside/'level.dat').write_bytes(level)
    (base/'link').symlink_to(outside,target_is_directory=True);check_layout();reset()
    (base/'level.dat').write_bytes(level);check_layout();reset()
    create('world');(base/'world/level.dat').write_bytes(struct.pack('<II',10,999)+payload);check_layout()
    reset();create('world');(base/'world/level.dat_old').write_bytes(level);check_layout('world/level.dat')
    reset();create('world');(base/'world/level.dat').unlink();(base/'world/level.dat').symlink_to(outside/'level.dat');check_layout()
    reset();create('world');shutil.rmtree(base/'world/db');(base/'world/db').symlink_to(outside/'db',target_is_directory=True);check_layout()
    reset();create('world');(base/'world/db/CURRENT').unlink();(base/'world/db/CURRENT').symlink_to(outside/'db/CURRENT');check_layout()
    reset();create('world');(base/'world/level.dat').write_bytes(struct.pack('<II',10,len(payload))+bytes.fromhex('03000000'));check_layout()
    reset();create('/'.join(['d']*12));check_layout('/'.join(['d']*12)+'/level.dat')
    reset();create('/'.join(['d']*13));check_layout()
    reset();create('world');(base/'world'/'noise').mkdir();check_layout('world/level.dat')
    reset();create('world');(base/'world'/('a'*181)).mkdir();check_layout()
    reset();create('world');(base/'world'/'sce_sys').mkdir();(base/'world'/'sce_sys'/'level.dat').write_bytes(level);check_layout('world/level.dat')
    reset();create('world');(base/'world'/'db'/'level.dat').write_bytes(level);check_layout('world/level.dat')
    rng=random.Random(3434)
    for i in range(64):
        reset()
        rel='/'.join('slot_'+str(rng.randrange(100000)) for _ in range(rng.randrange(1,10)))
        fallback=i%3==0
        create(rel,fallback)
        for j in range(rng.randrange(1,10)):(base/('unrelated_'+str(j))).mkdir()
        if i%8==0:create('second');check_layout()
        elif i%8==1:(base/rel/('level.dat_old' if fallback else 'level.dat')).write_bytes(level[:-1]);check_layout()
        else:check_layout(rel+'/'+('level.dat_old' if fallback else 'level.dat'))
    print(f'{checks} native world layout tests passed (flat/nested/fallback/ambiguous/symlink/depth/invalid/random).')

# Compile the production block handlers on the host with simulated HTTP bodies.
transfer_code=source[source.index('static void clear_transfer('):source.index('static int bx_handler(')]
transfer_state=source[source.index('static struct {'):source.index('static list_t* bx_owned_list;')]
transfer_host=r'''
#include <assert.h>
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#define BX_ROOT "./"
#define BX_MAX_INPUT (256ULL*1024*1024)
#define BX_MAX_ZIP (512ULL*1024*1024)
#define BX_CHUNK_BYTES (1024*1024)
#define BX_CHUNK_IDLE 900
#define WEB_METHOD_GET 1
#define WEB_METHOD_POST 2
typedef struct { int method, content_length, available; const char *body; } web_request_t;
typedef struct { char *data; size_t size; char type[8]; } web_response_t;
typedef int bx_record;
static pthread_mutex_t bx_lock=PTHREAD_MUTEX_INITIALIZER;
static int bx_id_valid(const char* p){return strlen(p)==32&&strspn(p,"0123456789abcdef")==32;}
static int bx_state_get(const char* p,bx_record* r){(void)p;(void)r;return 0;}
static int model_by_id(const char* p){return !strcmp(p,"model");}
static int web_body_read(web_request_t* req,void* data,size_t len){
    if(!req->available)return 0;
    if(len>(size_t)req->available)len=(size_t)req->available;
    memcpy(data,req->body,len);
    req->available-=(int)len;req->body+=len;return (int)len;
}
static int mkdirs(const char* path){
    char folder[300];snprintf(folder,sizeof(folder),"%s",path);
    *strrchr(folder,'/')=0;
    return mkdir(folder,0700)==0||errno==EEXIST?0:-1;
}
static void remove_job(const char* path,unsigned depth){
    (void)depth;char file[320];snprintf(file,sizeof(file),"%supload.zip",path);unlink(file);
}
static int reply(web_response_t* r,const char* text,const char* type){
    r->data=strdup(text);r->size=strlen(text);strcpy(r->type,type);return r->data!=NULL;
}
static int error_reply(web_response_t* r,const char* text){return reply(r,text,".json");}
static int backup_path(char* out,size_t n,const char* id,const char* suffix){
    return bx_id_valid(id)&&snprintf(out,n,"backups/%s%s",id,suffix)<(int)n;
}
'''+transfer_state+transfer_code+r'''
#define ID "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
static void test_chunk(int method,int requested,int available,int offset,const char* data,const char* expected){
    char route[128];snprintf(route,sizeof(route),"chunk/model/" ID "/5/%d",offset);
    web_request_t req={method,requested,available,data};
    web_response_t res={0};assert(chunk_reply(&req,&res,route));
    assert(strstr(res.data,expected));free(res.data);
}
int main(void){
    assert(!mkdir("jobs",0700)&&!mkdir("backups",0700));
    test_chunk(WEB_METHOD_POST,3,2,0,"ab","Bloco incompleto");
    test_chunk(WEB_METHOD_GET,0,0,0,"","\"offset\":0");
    test_chunk(WEB_METHOD_POST,3,3,0,"abc","\"offset\":3");
    test_chunk(WEB_METHOD_POST,3,3,0,"xyz","\"offset\":3");
    test_chunk(WEB_METHOD_POST,3,3,3,"xyz","Bloco acima");
    test_chunk(WEB_METHOD_POST,2,2,3,"de","\"offset\":5");
    FILE* f=fopen("jobs/" ID "/upload.zip","rb");assert(f);
    char got[8]={0};assert(fread(got,1,sizeof(got),f)==5&&!strcmp(got,"abcde"));assert(!fclose(f));
    f=fopen("backups/" ID ".zip","wb");assert(f&&fwrite(got,1,5,f)==5&&!fclose(f));
    web_response_t res={0};
    assert(backup_chunk_reply(&res,"backup-size/" ID)&&strstr(res.data,"\"bytes\":5"));free(res.data);
    assert(backup_chunk_reply(&res,"backup-part/" ID "/3")&&res.size==2&&!memcmp(res.data,"de",2));free(res.data);
    clear_transfer();assert(!bx_transfer.id[0]&&access("jobs/" ID "/upload.zip",F_OK));
    return 0;
}
'''
with tempfile.TemporaryDirectory(prefix='bx-transfer-') as td:
    tmp=Path(td)
    (tmp/'transfer.c').write_text(transfer_host)
    subprocess.run(['clang','-Wall','-Wextra','-Werror','-fsanitize=address,undefined','-pthread','transfer.c','-o','transfer-test'],cwd=tmp,check=True)
    subprocess.run(['./transfer-test'],cwd=tmp,check=True)
    print('Native block upload, duplicate offset, incomplete body and backup block checks passed.')
