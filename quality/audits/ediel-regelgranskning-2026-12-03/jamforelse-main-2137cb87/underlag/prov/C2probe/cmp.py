import gzip,json,collections,re
R=[json.loads(l) for l in gzip.open('omrade_C2.jsonl.gz','rt')]
M=json.load(open('C2probe/matrix.json')); S=json.load(open('C2probe/subtype.json')); D=json.load(open('C2probe/dep.json'))
GRP={'Elanvändare':'END_USER_GROUP','Anläggning':'INSTALLATION_GROUP','Fakturamottagare':'INVOICEE_GROUP'}
def variant_info(r):
    k=r['kolumner']; v=k.get('Variant') or k.get('Meddelande')
    if r['flik']=='Fält för Z04A och Z25':
        return {'Z04A':('Z04','A'),'Z03-Z25':('Z03','H'),'Z04-Z25':('Z04','H'),'Z05-Z25':('Z05','H')}[v]
    m=re.match(r'(Z\d\d)([A-Z]+)',v); return (m.group(1),m.group(2))
def code_status(code,sub,f):
    key=GRP.get(f,f)
    if key not in M: return None,None
    base=M[key]['req'][code]
    sk=f'{code}:{"227" if key=="END_USER_GROUP" and code in ("Z06","Z09","Z14") else key}'
    if sk in S and sub in S[sk]['out']: return {'required':'R','optional':'O','forbidden':'-'}[S[sk]['out'][sub]],('sub',S[sk]['line'])
    if base=='D': return 'D',('dep',D.get(f'{code}:{key}',{}).get('line'),D.get(f'{code}:{key}',{}).get('cond'))
    return base,('mat',M[key]['line'])
FL=['Fält för Z04A och Z25','E fältmatris','Z08H LK fältmatris','Z09D fältmatris','Z09FG fältmatris','Z09B fältmatris','Z04D och Z10M fält']
c=collections.Counter()
for r in R:
    if r['flik'] not in FL or r['giltig_fran'].startswith('2027'): continue
    k=r['kolumner']; f=k.get('Fält') or k.get('Fält eller grupp')
    st=k.get('Tillämpad status') or k.get('Status')
    code,sub=variant_info(r)
    cs,src=code_status(code,sub,f)
    c[(code+sub,st,cs)]+=1
for kk,v in sorted(c.items()): print(v,kk)
print('=====MISMATCH')
seen=set()
for r in R:
    if r['flik'] not in FL or r['giltig_fran'].startswith('2027'): continue
    k=r['kolumner']; f=k.get('Fält') or k.get('Fält eller grupp')
    st=k.get('Tillämpad status') or k.get('Status')
    code,sub=variant_info(r)
    if code+sub in ('Z09B','Z09D','Z09E','Z09F','Z09G','Z08H','Z08LK','Z03H'): continue
    cs,src=code_status(code,sub,f)
    norm={'R':'R','D→R':'R','UTELÄMNA':'-','D-FALSKT':'-','D-falskt':'-','–':'-','O':'O','D':'D','O-OM-MÖJLIGT':'O'}.get(st,st)
    if norm==cs or (norm in('D','O') and cs in ('D','O') and False): continue
    key=(code+sub,f,st,cs)
    if key in seen: continue
    seen.add(key)
    bygg=k.get('När och hur fältet byggs') or k.get('Byggvillkor') or ''
    mot=k.get('Vad mottagaren kontrollerar') or k.get('Mottagarens kontroll') or ''
    print(r['id'],r['sakerhet'],code+sub,k.get('Gren',''),f,'|',st,'vs',cs,src,'\n   B:',bygg[:250],'\n   M:',mot[:250])
