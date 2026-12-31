import runpy
globals().update(runpy.run_path("prepare.py"))
t='dfda71d92085248244c6e6764aa66c4e2e03eb20'
baseline=git('show',t+':supabase/schema.sql')
target=raw('supabase/schema.sql')
order=next((j/'renumber1033').glob('*79290_*.sql')).read_bytes()
for suffix,old,new in [('start935/offer_start.sql',b'anchor',b'patch'),('start939/receipt.sql',b'old',b'new')]:
 sql=(j/suffix).read_bytes()
 fn=sql.split(b"target regprocedure:='public.")[1].split(b'(')[0]
 def body(s):
  x=s.split(b'CREATE FUNCTION public.'+fn+b'(')
  assert len(x)==2
  return x[1].split(b'AS $$')[1].split(b'$$;',1)[0]
 before=body(baseline)
 print(suffix,fn.decode(),sha(before))
 if old==b'old':
  anchor=b'  return jsonb_build_object('
  insert=order.split(b'anchor||$insert$')[1].split(b'$insert$')[0]
  assert before.count(anchor)==1
  before=before.replace(anchor,anchor+insert)
 assert before==body(target)
 print('After #1647 79290, matches A',sha(before))
 hashes=re.findall('[0-9a-f]{64}',sql.decode())
 assert len(hashes)==2 and sha(before)==hashes[0]
 y=before
 for z in sql.split(b'$'+old+b'$')[1::2]:
  # SQL replacement pairs parsed below, identified by literal delimiters
  assert y.count(z)==1
 words=re.findall(r'\$'+old.decode()+r'\$(.*?)\$'+old.decode()+r'\$,\$'+new.decode()+r'\$(.*?)\$'+new.decode()+r'\$',sql.decode(),flags=re.S)
 assert len(words)==(4 if old==b'anchor' else 1)
 for w,v in words:y=y.replace(w.encode(),v.encode())
 assert sha(y)==hashes[1]
 print('Predicted',sha(y))
for p in ['lib/supabase/tenantDb.ts','lib/supabase/tenantQuery.ts','lib/time/stockholm.ts','lib/operations/switchStartDate.ts','__tests__/setup.ts']:
 assert raw(p)==(Path('/tmp/gridex-bild536')/p).read_bytes()
print('Original tenant, calendar and setup dependencies match')
