import sys; sys.dont_write_bytecode=True
import re,textwrap,subprocess,ast,difflib,json,hashlib
P='/tmp/claude-0/s/331777612719/scratchpad/'; B0='622c87bec'
src=textwrap.dedent(subprocess.check_output(['git','show',B0+':.github/workflows/ediel-db01-current-native.yml'],text=True).split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0])
ns={}; exec('import re\n'+re.search(r'^def blocks\(.*?(?=^\S)',src,re.S|re.M)[0],ns); B=ns['blocks']
o=B(subprocess.check_output(['git','show',B0+':supabase/schema.sql']).decode()); n=B(open('supabase/schema.sql',newline='').read()); base=B(open(P+'base56.sql').read())
D=open(P+'db01-delta15.txt').read().split('\n'); L=lambda p:[ast.literal_eval(l[len(p):]) for l in D if l.startswith(p+'(')]
sel_new,sel_ch,sel_gone=L('ny '),L('ändrad '),L('borta '); sha=lambda x:hashlib.sha256(x.encode()).hexdigest()
