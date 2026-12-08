import gzip,json,collections,re,sys
sys.path.insert(0,'C2probe')
from wires import W,present
R=[json.loads(l) for l in gzip.open('omrade_C2.jsonl.gz','rt')]
FL=['Fält för Z04A och Z25','E fältmatris','Z08H LK fältmatris','Z09D fältmatris','Z09FG fältmatris','Z09B fältmatris']
def vkey(r):
    k=r['kolumner']; v=k.get('Variant'); g=k.get('Gren','')
    if r['flik']=='Fält för Z04A och Z25': return {'Z03-Z25':'Z03H'}.get(v)
    if v=='Z09D': return 'Z09D:'+g
    return v if v in W else None
c=collections.Counter(); bad=collections.defaultdict(list)
for r in R:
    if r['flik'] not in FL or r['giltig_fran'].startswith('2027'): continue
    vk=vkey(r)
    if not vk: continue
    k=r['kolumner']; f=k.get('Fält') or k.get('Fält eller grupp'); st=k.get('Tillämpad status') or k.get('Status')
    p=present(W[vk],f)
    exp={'R':True,'D→R':True,'R+BILATERALT-VARIANTVILLKOR':True,'UTELÄMNA':False,'D-FALSKT':False}.get(st)
    res='OPT' if exp is None else ('OK' if p==exp else 'MISS')
    c[(vk,res)]+=1
    if res=='MISS': bad[(vk,f,st,p)].append(r['id'])
for kk,v in sorted(c.items()): print(v,kk)
for kk,v in bad.items(): print(kk,len(v),v[0])
