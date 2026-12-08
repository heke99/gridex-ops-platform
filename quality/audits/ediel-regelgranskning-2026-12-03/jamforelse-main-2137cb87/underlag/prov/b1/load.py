import gzip,json,re
FMAP={'Anläggning':'INSTALLATION_GROUP','Elanvändare':'END_USER_GROUP','Fakturamottagare':'INVOICEE_GROUP'}
def load(path):
    P=[json.loads(l) for l in gzip.open(path,'rt',encoding='utf-8')]
    for p in P:
        v=p['variant']; m=re.match(r'(Z\d\d)-?(.*)$',v)
        code=m.group(1); st=m.group(2)
        if st=='Z25': st='H'
        p['_code']=code; p['_sub']=st
        p['_field']=FMAP.get(p['falt'],p['falt'])
        k=p['kolumner']; vil=k.get('Villkor','')
        s=vil.strip()[0]
        p['_st_sub']={'–':'-','-':'-'}.get(s,s)
        mm=re.search(r'Huvudtyp Z\d\d: ([RDO–-])',vil)
        p['_st_main']=({'–':'-'}.get(mm.group(1),mm.group(1)) if mm else None)
        p['_v']='26' if p['giltig_fran']=='2026-04-01' else '27'
    return P
