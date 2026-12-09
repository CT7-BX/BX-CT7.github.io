/* SPDX-License-Identifier: GPL-3.0-or-later */
#ifndef BX_STARTUP_H
#define BX_STARTUP_H

#define BX_VERSION "5.0.3-candidate"
#ifndef BX_DIAG_ROOT
#define BX_DIAG_ROOT "/data/bx-world"
#endif

/* Pass only fixed stage names. Never include runtime data in a checkpoint. */
int bx_checkpoint(const char *stage);
int bx_import_checkpoint(const char *stage);

#endif
