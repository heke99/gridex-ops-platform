exec(open('/tmp/claude-0/s/331777612719/scratchpad/bin/fn15.py').read())
import json
inst=json.loads(subprocess.run(['python3','-c','''
import re,subprocess
D=open("%sdb01-delta15.txt").read()
G=[eval(l.split(" ",1)[1]) for l in D.split("\\n") if l.startswith(("ny (","ändrad ("))]; W=[eval(re.match(r"\\s+(\\(.*\\)) (EJ GUARD|GUARD)$",l)[1]) for l in D.split("\\n") if re.match(r"\\s+\\(.*GUARD$",l)]
import json;print(json.dumps(sorted({k for k in G+W if k[1]=="FUNCTION"})))'''%P],capture_output=True,text=True).stdout); inst=[tuple(k) for k in inst]
