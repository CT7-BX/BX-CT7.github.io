/* SPDX-License-Identifier: GPL-3.0-or-later */
#ifndef BX_FS_H
#define BX_FS_H
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
#include <string.h>
/* OpenOrbis may provide an lstat stub that always fails with ENOSYS.
 * Never fall back to stat(path), which follows symlinks. */
static inline int bx_file_stat(const char* path,struct stat* st)
{
#ifndef BX_TEST_NO_LSTAT
    if(lstat(path,st)==0)return 0;
    if(errno!=ENOSYS&&errno!=EOPNOTSUPP)return -1;
#endif
    int fd=open(path,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
    if(fd<0)return -1;
    memset(st,0,sizeof(*st));
    int rc=fstat(fd,st),saved=errno;
    if(rc==0){
        if(S_ISREG(st->st_mode)){
            /* Obtain the size from the descriptor, not an SDK-dependent stat offset. */
            off_t end=lseek(fd,0,SEEK_END);
            if(end<0){rc=-1;saved=errno;}else st->st_size=end;
        }else if(!S_ISDIR(st->st_mode)){rc=-1;saved=EINVAL;}
    }
    if(close(fd)&&rc==0){rc=-1;saved=errno;}
    if(rc)errno=saved;
    return rc;
}
#endif
