/* SPDX-License-Identifier: GPL-3.0-or-later */
#ifndef BX_STATE_H
#define BX_STATE_H
#include <stdint.h>
#include <stddef.h>
enum bx_phase { BX_RECEIVING=1, BX_VALIDATING, BX_PREPARING, BX_CREATING,
    BX_COPYING, BX_VERIFYING, BX_FINALIZING, BX_COMPLETE, BX_ERROR, BX_INTERRUPTED };
typedef struct {
    uint32_t magic, version, size, phase, failed_phase;
    char id[33], model[32], save_id[64], error[192];
    uint64_t started, updated, done, total;
} bx_record;
int bx_id_valid(const char* id);
int bx_state_init(const char* root);
/* 1: new durable job, 2: existing job, 0: unavailable or invalid. */
int bx_state_begin(const char* id, const char* model);
int bx_state_get(const char* id, bx_record* out);
/* 1: snapshot; 0: no job; -1: writer busy. Never waits or reads disk. */
int bx_state_snapshot(bx_record* out);
int bx_state_update(unsigned phase, uint64_t done, uint64_t total,
                    const char* error, const char* save_id);
void bx_state_progress(uint64_t bytes);
size_t bx_state_list(bx_record* out, size_t maximum);
const char* bx_phase_name(unsigned phase);
unsigned bx_percent(const bx_record* record);
#endif
