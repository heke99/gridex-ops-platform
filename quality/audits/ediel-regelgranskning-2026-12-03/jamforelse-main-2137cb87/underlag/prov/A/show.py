import gzip,json,sys
P={json.loads(l)['id']:json.loads(l) for l in gzip.open(sys.argv[1],'rt',encoding='utf-8')}
for i in sys.argv[2:]:
  p=P[i]; print('=====',i,p['sakerhet'],p['giltig_fran'],p['lucka'],p['provar_regel'])
  print('REGEL:',p['regel']); print('FB:',p['forvantat_beteende']); print('TF:',p['testfall'][:600]); print('CIT:',(p['kalla_citat'] or '')[:500]); print('GRUND:',p['sakerhet_grund'][:300])
