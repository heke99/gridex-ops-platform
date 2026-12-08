import gzip,json,sys
D='/home/user/gridex-ops-platform/quality/audits/ediel-regelgranskning-2026-12-03/'
want=set(sys.argv[1:])
for l in gzip.open(D+'regelmatris-v54/regler_v54.jsonl.gz','rt'):
  m=json.loads(l)
  if m['id'] in want:
    print('=====',m['id'],m['sakerhet'],m['flik'],m['rad'],m['meddelande'],m['variant'],m['falt'],m['riktning'],m.get('provar_regel'))
    print('REGEL:',m['regel']); print('FÖRV:',m['forvantat_beteende']); print('TF:',m['testfall']); print('KÄLLA:',m['kalla_dokument'],m['kalla_sida'],'|',(m['kalla_citat'] or '')[:400]); print('GRUND:',(m['sakerhet_grund'] or '')[:300])
    for k,v in m['kolumner'].items():
      if v: print('  ',k,':',str(v)[:300])
