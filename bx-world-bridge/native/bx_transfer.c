/* SPDX-License-Identifier: GPL-3.0-or-later
 * Private one-slot upload journal per local user. Caller serializes all operations.
 * Confirmed offset advances only after data sync and atomic journal replacement.
 * A torn/unacknowledged tail is overwritten on retry, never trusted as committed.
 */
#include "bx_transfer.h"
#include "bx_fs.h"
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <sys/stat.h>
#define BX_TRANSFER_MAGIC 0x42585431u
static int path(char* out,size_t cap,const char* root,const char* leaf){
    int n=snprintf(out,cap,"%s%s",root,leaf);return n>0&&(size_t)n<cap;
}
static int hexstr(const char* s,size_t len){
    if(!s||strlen(s)!=len)return 0;
    for(size_t i=0;i<len;i++)if(!((s[i]>='a'&&s[i]<='f')||(s[i]>='0'&&s[i]<='9')))return 0;
    return 1;
}
static int valid(const bx_transfer* t){
    return t->magic==BX_TRANSFER_MAGIC&&t->id[32]==0&&hexstr(t->id,32)&&t->fingerprint[8]==0&&hexstr(t->fingerprint,8)&&memchr(t->model,0,sizeof(t->model))&&t->model[0]&&t->total>0&&t->total<=BX_TRANSFER_MAX&&t->confirmed<=t->total&&(t->confirmed==t->total||t->confirmed%BX_CHUNK_BYTES==0);
}
static int put(int fd,const unsigned char* p,size_t n){
    while(n){ssize_t w=write(fd,p,n);if(w<0&&errno==EINTR)continue;if(w<=0)return 0;p+=w;n-=(size_t)w;}return 1;
}
static int get(int fd,unsigned char* p,size_t n){
    while(n){ssize_t r=read(fd,p,n);if(r<0&&errno==EINTR)continue;if(r<=0)return 0;p+=r;n-=(size_t)r;}return 1;
}
static int store(const char* root,const bx_transfer* t){
    char meta[320],tmp[320];if(!path(meta,sizeof(meta),root,"upload.state")||!path(tmp,sizeof(tmp),root,"upload.tmp"))return 0;
    int fd=open(tmp,O_WRONLY|O_CREAT|O_TRUNC|O_NOFOLLOW,0600);if(fd<0)return 0;
    int ok=put(fd,(const unsigned char*)t,sizeof(*t))&&!fsync(fd);if(close(fd))ok=0;
    if(ok&&rename(tmp,meta))ok=0;
    if(!ok)unlink(tmp);
    return ok;
}
uint32_t bx_transfer_crc(const unsigned char* data,size_t n){
    uint32_t table[256];for(unsigned i=0;i<256;i++){uint32_t c=i;for(int j=0;j<8;j++)c=(c>>1)^((c&1)?0xedb88320u:0);table[i]=c;}
    uint32_t c=0xffffffffu;for(size_t i=0;i<n;i++)c=table[(c^data[i])&255]^(c>>8);return c^0xffffffffu;
}
int bx_transfer_read(const char* root,bx_transfer* t){
    char meta[320],part[320];if(!path(meta,sizeof(meta),root,"upload.state")||!path(part,sizeof(part),root,"upload.part"))return -1;
    int fd=open(meta,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);if(fd<0)return errno==ENOENT?0:-1;
    struct stat st;int ok=!fstat(fd,&st)&&S_ISREG(st.st_mode)&&lseek(fd,0,SEEK_END)==(off_t)sizeof(*t)&&lseek(fd,0,SEEK_SET)==0&&get(fd,(unsigned char*)t,sizeof(*t));close(fd);
    if(!ok||!valid(t)||bx_file_stat(part,&st)||!S_ISREG(st.st_mode)||st.st_size<0||(uint64_t)st.st_size<t->confirmed||(uint64_t)st.st_size>t->total)return -1;
    return 1;
}
int bx_transfer_matches(const bx_transfer* t,const char* id,const char* model,const char* fingerprint,uint64_t total){
    return valid(t)&&!strcmp(t->id,id)&&!strcmp(t->model,model)&&!strcmp(t->fingerprint,fingerprint)&&t->total==total;
}
int bx_transfer_begin(const char* root,const char* id,const char* model,const char* fingerprint,uint64_t total,bx_transfer* t){
    int r=bx_transfer_read(root,t);if(r!=0)return r==1&&bx_transfer_matches(t,id,model,fingerprint,total);
    if(!hexstr(id,32)||!hexstr(fingerprint,8)||!model||!*model||strlen(model)>=sizeof(t->model)||!total||total>BX_TRANSFER_MAX)return 0;
    memset(t,0,sizeof(*t));t->magic=BX_TRANSFER_MAGIC;memcpy(t->id,id,32);strcpy(t->model,model);memcpy(t->fingerprint,fingerprint,8);t->total=total;
    char part[320];if(!path(part,sizeof(part),root,"upload.part"))return 0;
    int fd=open(part,O_WRONLY|O_CREAT|O_TRUNC|O_NOFOLLOW,0600);if(fd<0)return 0;
    int ok=!fsync(fd);if(close(fd))ok=0;return ok&&store(root,t);
}
int bx_transfer_block_size(uint64_t remaining,size_t n){
    return n>0&&n<=BX_CHUNK_MAX&&(uint64_t)n<=remaining&&((uint64_t)n==remaining||n==BX_CHUNK_BYTES||n==2*BX_CHUNK_BYTES||n==4*BX_CHUNK_BYTES);
}
int bx_transfer_append(const char* root,bx_transfer* t,uint64_t offset,const unsigned char* data,size_t n,uint32_t crc){
    if(!valid(t)||offset!=t->confirmed||offset>=t->total||!data)return 0;
    uint64_t remaining=t->total-offset;
    if(!bx_transfer_block_size(remaining,n)||bx_transfer_crc(data,n)!=crc)return 0;
    char part[320];if(!path(part,sizeof(part),root,"upload.part"))return 0;
    int fd=open(part,O_WRONLY|O_NOFOLLOW);if(fd<0)return 0;
    struct stat st;int ok=!fstat(fd,&st)&&S_ISREG(st.st_mode)&&lseek(fd,(off_t)offset,SEEK_SET)==(off_t)offset&&put(fd,data,n)&&!fsync(fd);
    if(close(fd))ok=0;
    if(!ok)return 0;
    bx_transfer next=*t;next.confirmed+=n;if(!store(root,&next))return 0;*t=next;return 1;
}
int bx_transfer_verify(const char* root,const bx_transfer* t){
    char part[320];if(!valid(t)||t->confirmed!=t->total||!path(part,sizeof(part),root,"upload.part"))return 0;
    int fd=open(part,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);if(fd<0)return 0;
    struct stat st;int ok=!fstat(fd,&st)&&S_ISREG(st.st_mode)&&lseek(fd,0,SEEK_END)==(off_t)t->total&&lseek(fd,0,SEEK_SET)==0;
    uint32_t table[256];for(unsigned i=0;i<256;i++){uint32_t c=i;for(int j=0;j<8;j++)c=(c>>1)^((c&1)?0xedb88320u:0);table[i]=c;}
    unsigned char b[16384];uint64_t got=0;uint32_t crc=0xffffffffu;
    while(ok&&got<t->total){size_t n=t->total-got>sizeof(b)?sizeof(b):(size_t)(t->total-got);if(!get(fd,b,n)){ok=0;break;}for(size_t i=0;i<n;i++)crc=table[(crc^b[i])&255]^(crc>>8);got+=n;}
    if(close(fd))ok=0;
    char actual[9];snprintf(actual,sizeof(actual),"%08x",(unsigned)(crc^0xffffffffu));return ok&&got==t->total&&!strcmp(actual,t->fingerprint);
}
int bx_transfer_move(const char* root,const bx_transfer* t,const char* target){
    char part[320],meta[320];struct stat st;
    if(!valid(t)||t->confirmed!=t->total||!path(part,sizeof(part),root,"upload.part")||!path(meta,sizeof(meta),root,"upload.state")||bx_file_stat(part,&st)||!S_ISREG(st.st_mode)||(uint64_t)st.st_size!=t->total)return 0;
    if(rename(part,target))return 0;
    if(unlink(meta)){/* The upload was moved; remove stale state on explicit discard. */ return 0;}
    return 1;
}
int bx_transfer_discard(const char* root){
    char part[320],meta[320],tmp[320];if(!path(part,sizeof(part),root,"upload.part")||!path(meta,sizeof(meta),root,"upload.state")||!path(tmp,sizeof(tmp),root,"upload.tmp"))return 0;
    if(unlink(meta)&&errno!=ENOENT)return 0;
    if(unlink(part)&&errno!=ENOENT)return 0;
    if(unlink(tmp)&&errno!=ENOENT)return 0;
    return 1;
}
