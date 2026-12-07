import json,sys
r=json.load(open(sys.argv[1]))
out={}
for x in r:
  e=x['exp']; s=x['send']; rc=x['recv']
  ap=next((p for p in rc['plan'] if p['f']=='APERAK'),None); ct=next((p for p in rc['plan'] if p['f']=='CONTRL'),None)
  errs=[tuple(z) for z in (ap['errs'] if ap else [])]
  sendblk = None if s is None else (not s['ok'] and len(s['newBlock'])>0)
  checks=[]
  rv=e.get('ravalidering')
  if rv is False and s is not None: checks.append(('rav=false',sendblk))
  if rv is True and s is not None: checks.append(('rav=true',sendblk is False))
  m=e.get('mottagning')
  if m=='rejected': checks.append(('mot=rejected', bool(ap and ap['o']=='negative')))
  if m=='accepted': checks.append(('mot=accepted', bool(ap and ap['o']=='positive') and (ct and ct['o']=='positive')))
  if m=='not_applicable': checks.append(('mot=n/a(teknisk)', bool(ct and ct['o']=='negative') or ap is None))
  if e.get('tekniskt_besked')=='negative' or e.get('syntax') is False: checks.append(('CONTRL neg', bool(ct and ct['o']=='negative')))
  if e.get('a204') and m in('rejected','accepted'): checks.append((f"a204={e['a204']}", x.get('fn')==e['a204'] or (e['a204']=='34' and m=='accepted')))
  if e.get('fel'):
    for erc,f,li in e['fel']: checks.append((f"{erc}/{f}", any(z[0]==erc and z[1]==f for z in errs)))
  if e.get('falt_erc'):
    fs=e.get('felalternativ') or [e.get('falt')]
    checks.append((f"{e['falt_erc']}/{'|'.join(fs)}", any(z[0]==e['falt_erc'] and z[1] in fs for z in errs)))
  if e.get('erc')=='100': checks.append(('pos100', bool(ap and ap['o']=='positive')))
  ok=all(c[1] for c in checks)
  act=f"sänd={'-' if s is None else ('spärr '+','.join(sorted(set(b.split(':')[0]+(':'+b.split(':')[1] if b.split(':')[1] else '') for b in s['newBlock'])))[:160] if sendblk else 'godkänd')}; mott={rc['s']}/{rc['a']} CONTRL={ct['o'] if ct else '-'} APERAK={(ap['o'] if ap else '-')}{'/'+str(x.get('fn')) if ap else ''} {' '.join(z[0]+'/'+z[1] for z in errs)}"
  out[x['id']]={'checks':checks,'ok':ok,'act':act,'prov':x['prov'],'krav':e.get('krav','')}
json.dump(out,open(sys.argv[2],'w'),ensure_ascii=False,indent=0)
for k,v in out.items():
  print(('OK ' if v['ok'] else 'FEL')+(' (inga förväntningar)' if not v['checks'] else ''),k,[c for c in v['checks'] if not c[1]],'|',v['act'][:230])
