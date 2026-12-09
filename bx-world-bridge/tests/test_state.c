/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "bx_state.h"
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <pthread.h>
#include <assert.h>

static const char* a="00000000000000000000000000000001";
static const char* b="00000000000000000000000000000002";
static const char* c="00000000000000000000000000000003";
static const char* d="00000000000000000000000000000004";
static const char* corrupt="00000000000000000000000000000005";
static int results[12];
static void* contender(void* arg){size_t i=(size_t)arg;results[i]=bx_state_begin(d,"BedrockWorldmodel@P1");return NULL;}
int main(int argc,char** argv)
{
    assert(argc==2);const char* root=argv[1];bx_record record;
    assert(bx_state_init(root));
    assert(bx_state_snapshot(&record)==0);
    assert(bx_id_valid(a)&&!bx_id_valid("../bad")&&!bx_id_valid("0000000000000000000000000000000A"));
    assert(bx_state_begin(a,"BedrockWorldmodel@P1")==1);
    assert(bx_state_begin(a,"BedrockWorldmodel@P1")==2);
    assert(bx_state_begin(b,"BedrockWorldmodel@P1")==0); /* one active writer */
    assert(bx_state_get(a,&record)&&record.phase==BX_RECEIVING&&bx_percent(&record)==0);
    assert(bx_state_update(BX_RECEIVING,0,100,NULL,NULL));
    bx_state_progress(50);assert(bx_state_get(a,&record)&&record.done==50&&bx_percent(&record)==15);
    assert(bx_state_snapshot(&record)==1&&record.done==50&&record.phase==BX_RECEIVING);
    assert(bx_state_update(BX_VALIDATING,0,0,NULL,NULL));
    assert(!bx_state_update(BX_RECEIVING,0,0,NULL,NULL)); /* no backwards phases */
    assert(bx_state_update(BX_PREPARING,0,100,NULL,NULL));
    assert(bx_state_update(BX_CREATING,0,100,NULL,"BedrockWorldnew@P1"));
    assert(bx_state_update(BX_COPYING,0,100,NULL,NULL));
    bx_state_progress(1000);assert(bx_state_get(a,&record)&&bx_percent(&record)==90);
    assert(bx_state_update(BX_VERIFYING,100,100,NULL,NULL));
    assert(bx_state_update(BX_FINALIZING,100,100,NULL,NULL));
    assert(bx_state_update(BX_COMPLETE,100,100,NULL,NULL));
    assert(!bx_state_update(BX_ERROR,0,0,"late error",NULL)); /* durable success cannot be clobbered */
    assert(bx_state_init(root)&&bx_state_get(a,&record)&&record.phase==BX_COMPLETE);
    assert(!strcmp(record.save_id,"BedrockWorldnew@P1")&&bx_percent(&record)==100);
    assert(bx_state_begin(a,"BedrockWorldmodel@P1")==2); /* receipt survives restart */
    assert(bx_state_begin(b,"BedrockWorldmodel@P1")==1);
    assert(bx_state_update(BX_CREATING,0,100,NULL,"BedrockWorldpartial@P1"));
    assert(bx_state_init(root)&&bx_state_get(b,&record)&&record.phase==BX_INTERRUPTED);
    assert(!strcmp(record.save_id,"BedrockWorldpartial@P1"));
    assert(bx_state_begin(b,"BedrockWorldmodel@P1")==2); /* no replay after an interrupted write */
    assert(bx_state_begin(c,"BedrockWorldmodel@P1")==1);
    assert(bx_state_update(BX_VALIDATING,0,0,NULL,NULL));
    assert(bx_state_update(BX_ERROR,0,0,"bad archive",NULL));
    assert(bx_state_get(c,&record)&&record.failed_phase==BX_VALIDATING&&!strcmp(record.error,"bad archive"));
    pthread_t threads[12];
    for(size_t i=0;i<12;i++)assert(!pthread_create(&threads[i],NULL,contender,(void*)i));
    int fresh=0,duplicates=0;for(size_t i=0;i<12;i++){pthread_join(threads[i],NULL);fresh+=results[i]==1;duplicates+=results[i]==2;}
    assert(fresh==1&&duplicates==11);
    assert(bx_state_update(BX_ERROR,0,0,"test done",NULL));
    char path[512];snprintf(path,sizeof(path),"%s/%s.job",root,corrupt);FILE* f=fopen(path,"wb");assert(f);fputs("bad",f);fclose(f);
    assert(!bx_state_get(corrupt,&record)&&!bx_state_begin(corrupt,"BedrockWorldmodel@P1"));
    bx_record records[3];assert(bx_state_list(records,3)==3);
    char missing[512];snprintf(missing,sizeof(missing),"%s/not-created",root);
    assert(!bx_state_init(missing)&&!bx_state_begin(a,"BedrockWorldmodel@P1"));
    puts("Durable receipts, interrupted-write recovery, phase order and concurrent duplicate admission passed.");
    return 0;
}
