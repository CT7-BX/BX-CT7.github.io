from pathlib import Path
import subprocess,tempfile
root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='bx-state-') as directory:
    work=Path(directory);binary=work/'state-test';data=work/'records';data.mkdir()
    subprocess.run(['clang','-Wall','-Wextra','-Werror','-fsanitize=address,undefined','-pthread','-DBX_TEST_NO_LSTAT','-I'+str(root/'native'),str(root/'native/bx_state.c'),str(root/'tests/test_state.c'),'-o',str(binary)],check=True)
    subprocess.run([str(binary),str(data)],check=True)
