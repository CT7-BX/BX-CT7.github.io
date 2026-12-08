/* SPDX-License-Identifier: GPL-3.0-or-later */
#ifndef BX_WEB_ABI_H
#define BX_WEB_ABI_H
#include <stddef.h>
#include <dbglogger_web.h>

_Static_assert(sizeof(void *) == 8, "Expected x86-64");
_Static_assert(WEB_METHOD_GET == 'G' && WEB_METHOD_POST == 'P', "HTTP method ABI");
_Static_assert(sizeof(web_request_t) == 40 && offsetof(web_request_t, resource) == 8
    && offsetof(web_request_t, content_length) == 24 && offsetof(web_request_t, body) == 32,
    "dbglogger request ABI");
_Static_assert(sizeof(web_response_t) == 24 && offsetof(web_response_t, data) == 8
    && offsetof(web_response_t, size) == 16, "dbglogger response ABI");
#endif
