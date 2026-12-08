"""Give PS4 HTTP workers a checked, explicit stack for nested file operations."""
from pathlib import Path
import sys
root=Path(sys.argv[1])
p=root/'include/web_port.h'
s=p.read_text()
old='#elif defined(__PS4__)\n// PS4 (OpenOrbis)\n#define WEB_WORKERS          4\n#define WEB_STACK_SIZE       0'
new=old.replace('WEB_STACK_SIZE       0','WEB_STACK_SIZE       (512*1024)')
assert s.count(old)==1
s=s.replace(old,new)
old='\tpthread_attr_init(&attr);\n\tif (WEB_STACK_SIZE)\n\t\tpthread_attr_setstacksize(&attr, WEB_STACK_SIZE);\n\tpthread_attr_setdetachstate(&attr, PTHREAD_CREATE_JOINABLE);'
new='\tif (pthread_attr_init(&attr) != 0) return 0;\n\tif ((WEB_STACK_SIZE && pthread_attr_setstacksize(&attr, WEB_STACK_SIZE) != 0) ||\n\t    pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_JOINABLE) != 0) {\n\t\tpthread_attr_destroy(&attr);\n\t\treturn 0;\n\t}'
assert s.count(old)==1
p.write_text(s.replace(old,new))
