import subprocess
from pathlib import Path
src='56dbfd6ac2ed448d73e299f69aa54b285b6e6a98'
def read(p):return subprocess.check_output(['git','-C','../execution879','show',src+':'+p]).decode()
p='lib/ediel/security/issuerInventoryProof.ts'
Path(p).write_text(read(p))
p='__tests__/ediel-issuer-inventory-proof.test.ts'
s=read(p).replace('let first: X509Certificate,','let third: X509Certificate, first: X509Certificate,').replace("  second = signed('03')","  second = signed('03')\n  third = signed('08')")
Path(p).write_text(s+Path('cases.txt').read_text())
