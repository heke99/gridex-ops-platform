from pathlib import Path
import subprocess,difflib
rev='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
with open('app.patch','w') as stream:
 for p in sorted(Path('work').rglob('*.ts*')):
  name=str(p.relative_to('work'))
  new=p.name in ['offer-switch-start.test.ts','offerStart.ts']
  old='' if new else subprocess.check_output(['git','-C','../execution879','show',rev+':'+name]).decode()
  stream.writelines(difflib.unified_diff(old.splitlines(True),p.read_text().splitlines(True),'/dev/null' if new else 'a/'+name,'b/'+name))
