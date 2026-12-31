from pathlib import Path
import sys,re
s=Path('../sign1059/work/supabase/schema.sql').read_text()
for t in sys.argv[1:]:
 mode,t=t.split(':') if ':' in t else ('',t)
 if '.' not in t:t='public.'+t
 if mode=='f':
  i=s.index('CREATE FUNCTION '+t+'(')
  print(s[i:].split('\n--',1)[0])
  continue
 if mode=='t':
  print('\n'.join(l for l in s.splitlines() if l.startswith('CREATE TRIGGER ') and ' ON '+t+' ' in l and ('INSERT' in l or 'UPDATE' in l)))
  continue
 i=s.index('CREATE TABLE '+t+' (')
 cols=s[i:].split('\n);',1)[0].splitlines()
 print(t)
 if mode=='a':print('\n'.join(cols))
 else: print(' '.join(x.strip().split()[0] for x in cols if x.strip() and 'CONSTRAINT' not in x))
