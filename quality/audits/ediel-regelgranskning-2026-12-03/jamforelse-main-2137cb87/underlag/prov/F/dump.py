import gzip,json,sys,re
P=[json.loads(l) for l in gzip.open('omrade_F.jsonl.gz','rt',encoding='utf-8')]
mode=sys.argv[1]; arg=sys.argv[2] if len(sys.argv)>2 else ''
W=int(sys.argv[3]) if len(sys.argv)>3 else 220
def sh(p):
  return f"{p['id']}|{p['sakerhet']}|{p['meddelande']}|{p['variant']}|{p['falt']}|{p['riktning']}|{p['giltig_fran']}|R:{p['regel'][:W]}|F:{p['forvantat_beteende'][:W]}"
for p in P:
  if mode=='flik' and p['flik']==arg: print(sh(p))
  elif mode=='id' and p['id']==arg: print(json.dumps(p,ensure_ascii=False,indent=1))
  elif mode=='grep' and re.search(arg,json.dumps(p,ensure_ascii=False)): print(sh(p))
  elif mode=='med' and p['meddelande']==arg: print(sh(p))
