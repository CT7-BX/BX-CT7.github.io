#include "bx_transfer.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
int main(int argc,char** argv){
    assert(argc==2);char root[256],part[300],dest[300];
    snprintf(root,sizeof(root),"%s/",argv[1]);snprintf(part,sizeof(part),"%supload.part",root);snprintf(dest,sizeof(dest),"%sfinal.zip",root);
    const char* id="0123456789abcdef0123456789abcdef",*model="BedrockWorldabc@P1",*fp="deadbeef";
    const size_t n=BX_CHUNK_BYTES;unsigned char* block=malloc(n);assert(block);memset(block,0x42,n);uint32_t crc=bx_transfer_crc(block,n);
    assert(bx_transfer_crc((const unsigned char*)"123456789",9)==0xcbf43926u);
    bx_transfer t;assert(bx_transfer_read(root,&t)==0);
    assert(bx_transfer_begin(root,id,model,fp,n+3,&t));assert(t.confirmed==0);
    assert(!bx_transfer_begin(root,id,model,"deadbee0",n+3,&t));
    assert(!bx_transfer_append(root,&t,1,block,n,crc));assert(!bx_transfer_append(root,&t,0,block,n,crc^1));
    assert(bx_transfer_append(root,&t,0,block,n,crc));assert(t.confirmed==n);
    assert(!bx_transfer_append(root,&t,0,block,n,crc));
    /* Simulate an interrupted write beyond the last durable journal offset. */
    FILE* f=fopen(part,"ab");assert(f);assert(fwrite("XX",1,2,f)==2);assert(!fclose(f));
    memset(&t,0,sizeof(t));assert(bx_transfer_read(root,&t)==1&&t.confirmed==n);
    assert(!bx_transfer_move(root,&t,dest));
    assert(bx_transfer_append(root,&t,n,(const unsigned char*)"end",3,bx_transfer_crc((const unsigned char*)"end",3)));
    assert(bx_transfer_read(root,&t)==1&&t.confirmed==n+3);
    assert(!bx_transfer_verify(root,&t));
    unsigned char* complete=malloc(n+3);assert(complete);memcpy(complete,block,n);memcpy(complete+n,"end",3);snprintf(t.fingerprint,sizeof(t.fingerprint),"%08x",(unsigned)bx_transfer_crc(complete,n+3));free(complete);assert(bx_transfer_verify(root,&t));
    assert(bx_transfer_move(root,&t,dest));assert(bx_transfer_read(root,&t)==0);
    f=fopen(dest,"rb");assert(f);assert(!fseek(f,(long)n,SEEK_SET));char tail[4]={0};assert(fread(tail,1,3,f)==3&&!strcmp(tail,"end"));assert(!fclose(f));
    assert(bx_transfer_begin(root,id,model,fp,3,&t));assert(bx_transfer_discard(root));assert(bx_transfer_read(root,&t)==0);
    assert(bx_transfer_block_size(16ULL*1024*1024,8*1024*1024));
    assert(bx_transfer_block_size(16ULL*1024*1024,16*1024*1024));
    assert(!bx_transfer_block_size(16ULL*1024*1024,3*1024*1024));
    assert(bx_transfer_block_size(7,7));
    assert(!bx_transfer_block_size(6,7));
    unsigned char* big=malloc(BX_CHUNK_MAX);assert(big);memset(big,0x23,BX_CHUNK_MAX);
    assert(bx_transfer_begin(root,id,model,fp,BX_CHUNK_MAX+3,&t));
    assert(bx_transfer_append(root,&t,0,big,2*n,bx_transfer_crc(big,2*n)));
    assert(bx_transfer_read(root,&t)==1&&t.confirmed==2*n);
    assert(bx_transfer_append(root,&t,2*n,big,n,bx_transfer_crc(big,n)));
    assert(bx_transfer_append(root,&t,3*n,big,n+3,bx_transfer_crc(big,n+3)));
    assert(bx_transfer_read(root,&t)==1&&t.confirmed==BX_CHUNK_MAX+3);
    assert(bx_transfer_discard(root));free(big);
    free(block);puts("Transfer journal checks passed: CRC, offsets, retry, torn tail, commit and discard.");return 0;
}
