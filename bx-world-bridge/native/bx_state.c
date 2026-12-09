/* SPDX-License-Identifier: GPL-3.0-or-later
 * Durable operation receipts. This module has no PS4 API dependencies.
 */
#include "bx_state.h"
#include "bx_fs.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <time.h>
#include <dirent.h>
#include <sys/stat.h>
#include <pthread.h>

#define BX_MAGIC 0x42584a33u
static pthread_mutex_t state_lock=PTHREAD_MUTEX_INITIALIZER;
static char state_root[256];
static bx_record active;
static int have_active;
static uint64_t last_flush;

int bx_id_valid(const char* id)
{
    if(!id || strlen(id)!=32) return 0;
    for(size_t i=0;i<32;i++)
        if(!((id[i]>='0'&&id[i]<='9')||(id[i]>='a'&&id[i]<='f'))) return 0;
    return 1;
}
static int state_path(char* out,size_t cap,const char* id,const char* suffix)
{
    return state_root[0] && bx_id_valid(id) &&
        snprintf(out,cap,"%s%s%s",state_root,id,suffix)<(int)cap;
}
static int load_record(const char* id,bx_record* out)
{
    char path[320];
    if(!state_path(path,sizeof(path),id,".job")) return 0;
    struct stat st;
    if(bx_file_stat(path,&st)||!S_ISREG(st.st_mode)||st.st_size!=sizeof(*out)) return 0;
    FILE* f=fopen(path,"rb");
    if(!f) return 0;
    int ok=fread(out,1,sizeof(*out),f)==sizeof(*out);
    fclose(f);
    return ok && out->magic==BX_MAGIC && out->version==1 && out->size==sizeof(*out) &&
        out->phase>=BX_RECEIVING && out->phase<=BX_INTERRUPTED &&
        memchr(out->id,0,sizeof(out->id)) && !strcmp(out->id,id) &&
        memchr(out->model,0,sizeof(out->model)) &&
        memchr(out->save_id,0,sizeof(out->save_id)) &&
        memchr(out->error,0,sizeof(out->error));
}
static int persist(const bx_record* record)
{
    char path[320],tmp[320];
    if(!state_path(path,sizeof(path),record->id,".job") ||
       !state_path(tmp,sizeof(tmp),record->id,".tmp")) return 0;
    FILE* f=fopen(tmp,"wb");
    if(!f) return 0;
    int ok=fwrite(record,1,sizeof(*record),f)==sizeof(*record);
    if(fflush(f)||fsync(fileno(f))) ok=0;
    if(fclose(f)) ok=0;
    if(ok && rename(tmp,path)) ok=0;
    if(!ok) unlink(tmp);
    return ok;
}
int bx_state_init(const char* root)
{
    if(!root || !*root || strlen(root)>=sizeof(state_root)-1) return 0;
    pthread_mutex_lock(&state_lock);
    snprintf(state_root,sizeof(state_root),"%s%s",root,root[strlen(root)-1]=='/'?"":"/");
    have_active=0;
    DIR* dir=opendir(state_root);
    if(!dir){ state_root[0]=0; pthread_mutex_unlock(&state_lock); return 0; }
    struct dirent* e;
    while((e=readdir(dir))) {
        if(strlen(e->d_name)!=36 || strcmp(e->d_name+32,".job")) continue;
        char id[33]; memcpy(id,e->d_name,32);id[32]=0;
        bx_record record;
        if(load_record(id,&record) && record.phase<BX_COMPLETE) {
            record.failed_phase=record.phase; record.phase=BX_INTERRUPTED; record.updated=(uint64_t)time(NULL);
            snprintf(record.error,sizeof(record.error),"Aplicativo encerrado antes da confirmacao. Confira o save antes de repetir.");
            persist(&record);
        }
    }
    closedir(dir);
    pthread_mutex_unlock(&state_lock);
    return 1;
}
int bx_state_begin(const char* id,const char* model)
{
    if(!bx_id_valid(id)||!model||strlen(model)>=sizeof(active.model)) return 0;
    pthread_mutex_lock(&state_lock);
    char path[320];bx_record old;
    if(!state_path(path,sizeof(path),id,".job")) {pthread_mutex_unlock(&state_lock);return 0;}
    if((have_active&&!strcmp(active.id,id))||load_record(id,&old)) {
        pthread_mutex_unlock(&state_lock);return 2;
    }
    /* A damaged receipt is not permission to create the world a second time. */
    if(access(path,F_OK)==0 || (have_active&&active.phase<BX_COMPLETE)) {
        pthread_mutex_unlock(&state_lock);return 0;
    }
    memset(&active,0,sizeof(active));
    active.magic=BX_MAGIC;active.version=1;active.size=sizeof(active);
    active.phase=BX_RECEIVING;active.started=active.updated=(uint64_t)time(NULL);
    snprintf(active.id,sizeof(active.id),"%s",id);
    snprintf(active.model,sizeof(active.model),"%s",model);
    int ok=persist(&active);have_active=ok;last_flush=active.updated;
    pthread_mutex_unlock(&state_lock);
    return ok;
}
int bx_state_get(const char* id,bx_record* out)
{
    if(!out||!bx_id_valid(id)) return 0;
    pthread_mutex_lock(&state_lock);
    int ok=have_active&&!strcmp(active.id,id);
    if(ok) *out=active; else ok=load_record(id,out);
    pthread_mutex_unlock(&state_lock);
    return ok;
}
int bx_state_snapshot(bx_record* out)
{
    if(!out)return 0;
    if(pthread_mutex_trylock(&state_lock)!=0)return -1;
    int ok=have_active;
    if(ok)*out=active;
    pthread_mutex_unlock(&state_lock);
    return ok;
}
int bx_state_update(unsigned phase,uint64_t done,uint64_t total,const char* error,const char* save_id)
{
    if(phase<BX_RECEIVING||phase>BX_INTERRUPTED) return 0;
    pthread_mutex_lock(&state_lock);
    if(!have_active || active.phase>=BX_COMPLETE || phase<active.phase) {
        pthread_mutex_unlock(&state_lock);return 0;
    }
    if(phase==BX_ERROR||phase==BX_INTERRUPTED)active.failed_phase=active.phase;
    active.phase=phase;active.done=done;active.total=total;active.updated=(uint64_t)time(NULL);
    if(error) snprintf(active.error,sizeof(active.error),"%s",error);
    if(save_id) snprintf(active.save_id,sizeof(active.save_id),"%s",save_id);
    int ok=persist(&active);
    if(!ok) {
        active.failed_phase=phase;active.phase=BX_INTERRUPTED;
        snprintf(active.error,sizeof(active.error),"Falha ao registrar o resultado. Confira os mundos antes de repetir.");
    }
    last_flush=active.updated;
    pthread_mutex_unlock(&state_lock);
    return ok;
}
void bx_state_progress(uint64_t bytes)
{
    pthread_mutex_lock(&state_lock);
    if(have_active && (active.phase==BX_RECEIVING||active.phase==BX_COPYING)) {
        active.done=bytes>UINT64_MAX-active.done?UINT64_MAX:active.done+bytes;
        active.updated=(uint64_t)time(NULL);
        if(active.updated>last_flush) {persist(&active);last_flush=active.updated;}
    }
    pthread_mutex_unlock(&state_lock);
}
size_t bx_state_list(bx_record* out,size_t maximum)
{
    if(!out||!maximum) return 0;
    pthread_mutex_lock(&state_lock);
    DIR* dir=opendir(state_root);size_t used=0;
    if(dir) {
        struct dirent* e;
        while((e=readdir(dir))) {
            if(strlen(e->d_name)!=36||strcmp(e->d_name+32,".job")) continue;
            char id[33];memcpy(id,e->d_name,32);id[32]=0;bx_record r;
            if(have_active&&!strcmp(active.id,id))r=active;
            else if(!load_record(id,&r))continue;
            size_t at=0;while(at<used&&out[at].started>=r.started)at++;
            if(at>=maximum)continue;
            size_t end=used<maximum?used:maximum-1;
            for(size_t i=end;i>at;i--)out[i]=out[i-1];
            out[at]=r;if(used<maximum)used++;
        }
        closedir(dir);
    }
    pthread_mutex_unlock(&state_lock);return used;
}
const char* bx_phase_name(unsigned phase)
{
    static const char* names[]={"unknown","receiving","validating","preparing","creating",
        "copying","verifying","finalizing","complete","error","interrupted"};
    return phase<=BX_INTERRUPTED?names[phase]:names[0];
}
unsigned bx_percent(const bx_record* r)
{
    if(!r) return 0;
    if(r->phase==BX_COMPLETE) return 100;
    if(r->phase==BX_RECEIVING) return r->total? (unsigned)(30.0*(r->done>r->total?r->total:r->done)/r->total):0;
    if(r->phase==BX_COPYING) return 55+(r->total?(unsigned)(35.0*(r->done>r->total?r->total:r->done)/r->total):0);
    switch(r->phase) {case BX_VALIDATING:return 35;case BX_PREPARING:return 45;
        case BX_CREATING:return 50;case BX_VERIFYING:return 92;case BX_FINALIZING:return 97;default:return 0;}
}
