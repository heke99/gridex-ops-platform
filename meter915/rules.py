"""Supply only original rule data using temporary, independent copies."""
from pathlib import Path
import tempfile, subprocess, sys
target=Path('lib/ediel/rules/generated')
source=Path('/tmp/signed659-Wy2cQJ5A/b')/target
target.parent.mkdir(parents=True,exist_ok=True)
assert target.parent.resolve()==Path.cwd()/target.parent
target.mkdir()
written=[]
try:
 for original in sorted(source.glob('*.json')):
  file=target/original.name
  with file.open('xb') as f:f.write(original.read_bytes())
  written.append(file)
  assert file.stat().st_nlink==1 and not file.is_symlink() and file.read_bytes()==original.read_bytes()
 sys.exit(subprocess.run(sys.argv[1:]).returncode)
finally:
 for item in written: item.unlink()
 target.rmdir()
