#include "bx_diagnostics.h"

#include <stdio.h>
#include <string.h>

int main(int argc, char **argv) {
    bx_diagnostic_report report;
    char output[512];
    const char *user_agent;
    int json_output = 0;

    if (argc == 2) {
        user_agent = argv[1];
    } else if (argc == 3 && strcmp(argv[1], "--json") == 0) {
        json_output = 1;
        user_agent = argv[2];
    } else {
        fprintf(stderr, "Uso: %s [--json] '<User-Agent do PS4>'\n", argv[0]);
        return 2;
    }

    bx_collect_diagnostics(user_agent, &report);
    if (json_output) {
        bx_format_diagnostics_json(&report, output, sizeof(output));
    } else {
        bx_format_diagnostics(&report, output, sizeof(output));
    }
    fputs(output, stdout);
    return report.firmware.detected ? 0 : 1;
}
