from pathlib import Path
import subprocess,tempfile
root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='bx-transfer-') as directory:
    work=Path(directory); binary=work/'transfer-test'; data=work/'data'; data.mkdir()
    subprocess.run(['clang','-Wall','-Wextra','-Werror','-fsanitize=address,undefined','-DBX_TEST_NO_LSTAT','-I'+str(root/'native'),str(root/'native/bx_transfer.c'),str(root/'tests/test_transfer.c'),'-o',str(binary)],check=True)
    subprocess.run([str(binary),str(data)],check=True)
