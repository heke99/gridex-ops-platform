import json,gzip,re
from collections import Counter,defaultdict
J='<JMF>'
src={}
for X in ['B1','B2','D']:
    for l in gzip.open(f'{J}/omrade_{X}.jsonl.gz','rt'):
        p=json.loads(l); src[(X,p['id'])]=p
R=json.load(open('rows.json'))
UTANFOR_ED=re.compile(r'^(V48-SE-F-CONTRACT-|V48-SE-F-SUMMARY-|V48-SE-F-INVOICE-|V48-SE-R-(PAID-SCOPE|CONTRACT-DOCS|CHANGE|BILLING|PAYMENT|FINAL|COMPLAINT|ARRANGEMENT-SWITCH|PUBLIC-10|MAIN-ACTIVITY|TRANSPORT|MEASUREMENT-LEGAL)$|V48-AV-F06|V48-B05$|V48-AV-R07$|ENERGI-LEGAL-LIMITS$)')
def cl(o):
    X,i,f,m,u=o['X'],o['id'],o['f'],o['mot'],o['u']
    p=src[(X,i)]; v=p.get('variant','') or ''; ml=m.lower()
    if u.startswith('SAKNAS'):
        if i in ('ES-15','TE-09','DGI-NEW-OBJECT','V30-TID-KÄLLA-10'): return 'V2-Z13-21D'
        if i=='OM-06': return 'V2-OMBUD-ECP'
        if X=='D' and ('energidelning' in ml or 'held' in ml):
            if UTANFOR_ED.match(i): return 'V2-ED-UTANFOR'
            if i in ('ENERGI-OLD-PERMISSION','ENERGI-TEST'): return 'V2-ED-DGI'
            if p['meddelande']=='ALLM' or p['meddelande'] in ('Z09D','Z09F'): return 'V2-ED-DDQ'
            return 'V2-ED-DGI'
        return '27A-GLOBAL'
    # FEL
    if X=='D':
        if f=='316': return 'V2-316'
        if f=='205': return 'V2-205'
        if i in ('Z1314-K-TRANS-SWAPPED','Z1518-K-F226-C-WRONG','Z1518-K-F226-A209','Z1518-K-F325-UNKNOWN'): return 'V2-KORRELATION'
        if i=='Z1518-K-REG-EXTRA': return 'V2-Z15-C829'
        if 'E37' in m or 'B77' in m: return 'V2-Z18-E37'
        if f=='260' or i in ('Z1314-K-AREA-WRONG','Z1518-K-F260-CONTENT','V30-Z14V-030','V30-Z14V-031','V30-Z14VH-030','V30-Z14VH-031'): return 'V2-260'
        return 'V2-Z14-MOTT'
    if f=='313' or (X=='B2' and '313' in m and ('Svk4' in m or '313' in f)): return 'V2-313'
    if f=='205': return 'V2-205'
    if f in ('311','312'): return 'V2-311-312'
    if f=='260': return 'V2-260'
    if X=='B1' and 'A904=242' in m: return 'V2-Z06-A904'
    if X=='B1' and v=='Z06E' and f in ('227','228','316','Elanvändare','231','232'): return 'V2-Z06E-UD'
    if X=='B1' and v=='Z09E': return 'V2-Z09E-ADR'
    if X=='B1' and (('fri token' in m) or ('fri sträng' in m) or ('fri text' in m)): return 'V2-SEND-KODLISTA'
    if f=='321': return 'V2-Z14VH-321'
    if f=='227' or (f=='249' and 'kontrollsiffra' in m): return 'V2-227'
    if f=='240': return 'V2-240'
    if f=='249': return 'V2-249'
    if i=='P-20': return 'V2-UNOC'
    if i=='FP-04-SVAR': return 'V2-BGM1004'
    if i=='FP-07-LUCKA': return 'V2-BLANDADE'
    if v.startswith('Z14') or 'Z14V' in m: return 'V2-Z14-MOTT'
    if f in ('217','220','222','242','254','259','513') or i=='V45-B07-SVAR': return 'V2-KODLISTA-MOTT'
    return '??'
out=[]
for o in R:
    o['k']=cl(o); out.append(o)
json.dump(out,open('rows_cl.json','w'),ensure_ascii=False)
c=Counter((o['k'],o['X']) for o in out)
for k,v in sorted(c.items()): print(k,v)
for o in out:
    if o['k']=='??': print('??',o['X'],o['id'],o['f'],o['mot'][:120])
