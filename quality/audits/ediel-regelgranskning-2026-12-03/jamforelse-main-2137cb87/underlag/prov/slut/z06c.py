import gzip,json,re,collections
D='/home/user/gridex-ops-platform/quality/audits/ediel-regelgranskning-2026-12-03/'
J={}
for l in gzip.open(D+'jamforelse-main-2137cb87/JAMFORELSE_v54_mot_main.jsonl.gz','rt'):
  r=json.loads(l); J[r['id']]=r
c=collections.Counter(); ids=[]
for l in gzip.open(D+'regelmatris-v54/regler_v54.jsonl.gz','rt'):
  m=json.loads(l)
  if 'Kombinations-ID' not in m['kolumner'] or m['id'] not in J: continue
  r=J[m['id']]
  fa=m['kolumner'].get('Fältavsteg och felkod','')
  mentioned=set(re.findall(r'fält (\d+) ·',fa))|{x for grp in re.findall(r'fält \[([^\]]*)\]',fa) for x in re.findall(r'\d+',grp)}
  mo=re.search(r'negativ APERAK (\[\[.*?\]\])',r['motivering'])
  if not mo: continue
  got=[tuple(x) for x in json.loads(mo.group(1).replace("'",'"'))]
  unm=[g for g in got if g[1] not in mentioned]
  if unm:
    c[(r['utfall'],r['kluster'] or '-')]+=1; ids.append(m['id'])
print(c)
open("z06_extra242_ids.txt","w").write("\n".join(ids)+"\n")
