/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "bx_startup.h"

#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#ifdef BX_SAFE_BOOT
#define BX_LOG BX_DIAG_ROOT "/startup-safe.log"
#else
#define BX_LOG BX_DIAG_ROOT "/startup-legacy.log"
#endif

static int write_checkpoint(const char *stage, const char *destination, const char *temporary)
{
    char record[96];
    size_t length = strlen(stage);
    if (length == 0 || strspn(stage, "abcdefghijklmnopqrstuvwxyz_") != length)
        return 0;

    int count = snprintf(record, sizeof(record), BX_VERSION "\n%s\n", stage);
    if (count < 0 || (size_t)count >= sizeof(record))
        return 0;
    if (mkdir(BX_DIAG_ROOT, 0700) < 0 && errno != EEXIST)
        return 0;

    int file = open(temporary, O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW, 0600);
    if (file < 0)
        return 0;

    ssize_t written;
    do {
        written = write(file, record, (size_t)count);
    } while (written < 0 && errno == EINTR);
    int saved = written == count && fsync(file) == 0;
    if (close(file) < 0)
        saved = 0;
    if (!saved || rename(temporary, destination) < 0) {
        unlink(temporary);
        return 0;
    }

    /* Some console filesystems do not support syncing a directory handle. */
    int directory = open(BX_DIAG_ROOT, O_RDONLY);
    if (directory >= 0) {
        (void)fsync(directory);
        close(directory);
    }
    return 1;
}

int bx_checkpoint(const char *stage)
{
    return write_checkpoint(stage, BX_LOG, BX_LOG ".tmp");
}

/* Caller holds bx_lock; distinct file cannot overwrite startup evidence. */
int bx_import_checkpoint(const char *stage)
{
    return write_checkpoint(stage, BX_DIAG_ROOT "/import.log", BX_DIAG_ROOT "/import.log.tmp");
}
