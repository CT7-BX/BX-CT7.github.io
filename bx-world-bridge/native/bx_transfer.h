/* SPDX-License-Identifier: GPL-3.0-or-later */
#ifndef BX_TRANSFER_H
#define BX_TRANSFER_H
#include <stdint.h>
#include <stddef.h>
#define BX_CHUNK_BYTES (4u*1024u*1024u)
#define BX_CHUNK_MAX (16u*1024u*1024u)
#define BX_TRANSFER_MAX (516ULL*1024*1024)
typedef struct {
    uint32_t magic;
    char id[33],model[32],fingerprint[9];
    uint64_t total,confirmed;
} bx_transfer;
int bx_transfer_block_size(uint64_t,size_t);
uint32_t bx_transfer_crc(const unsigned char*,size_t);
int bx_transfer_read(const char*,bx_transfer*);
int bx_transfer_matches(const bx_transfer*,const char*,const char*,const char*,uint64_t);
int bx_transfer_begin(const char*,const char*,const char*,const char*,uint64_t,bx_transfer*);
int bx_transfer_append(const char*,bx_transfer*,uint64_t,const unsigned char*,size_t,uint32_t);
int bx_transfer_verify(const char*,const bx_transfer*);
int bx_transfer_move(const char*,const bx_transfer*,const char*);
int bx_transfer_discard(const char*);
#endif
