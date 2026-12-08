/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "bx_startup.h"

#include <stdlib.h>
#include <string.h>

int main(void)
{
    if (!bx_checkpoint("main_enter"))
        return 1;

    /* Small, bounded libc probe independent of Apollo and the web server. */
    const size_t size = 8192;
    volatile unsigned char *buffer = malloc(size);
    if (!buffer) {
        bx_checkpoint("allocation_failed");
        return 1;
    }
    for (size_t i = 0; i < size; i++)
        buffer[i] = (unsigned char)i;
    for (size_t i = 0; i < size; i++) {
        if (buffer[i] != (unsigned char)i) {
            free((void *)buffer);
            bx_checkpoint("memory_check_failed");
            return 1;
        }
    }
    free((void *)buffer);
    return bx_checkpoint("safe_complete") ? 0 : 1;
}
