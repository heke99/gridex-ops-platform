# Parsar kodens PRODAT-tabeller som text (läser inte TS-kod som körs)
import re, json, sys
WT=sys.argv[1] if len(sys.argv)>1 else '../main-wt'
def read(p): return open(f'{WT}/{p}',encoding='utf-8').read()
CODES=['Z01','Z02','Z03','Z04','Z05','Z06','Z08','Z09','Z10','Z13','Z14','Z15','Z18']
def matrix():
    src=read('lib/ediel/prodat/prodat26AFieldMatrix.ts')
    rows={}
    for i,line in enumerate(src.splitlines(),1):
        m=re.search(r"\{fieldNumber:'([^']+)'(.*)\},?\s*$",line)
        if not m: continue
        body=m.group(2)
        req=re.search(r"requirements:\[([^\]]*)\]",body).group(1)
        req=re.findall(r"'([RDO-])'",req)
        d={'line':i,'field':m.group(1),'req':dict(zip(CODES,req))}
        for k in ['fieldKey','segmentPath','dateQualifier','dateKind','partyQualifier','registerScope','referenceScope','dateScope']:
            mm=re.search(k+r":'([^']*)'",body)
            if mm: d[k]=mm.group(1)
        for k in ['partyMaxLength','partyElement','partyComponents','cavComponent','linElement','linComponent','documentElement']:
            mm=re.search(k+r":(\d+)",body)
            if mm: d[k]=int(mm.group(1))
        av=re.search(r"allowedValues:(\[[^\]]*\]|PRODAT_26A_MESSAGE_CODES)",body)
        if av:
            d['allowed']=CODES if av.group(1)=='PRODAT_26A_MESSAGE_CODES' else re.findall(r"'([^']*)'",av.group(1))
        rows[d['field']]=d
    return rows
def subtype_reqs():
    src=read('lib/ediel/prodat/prodatSubtypeRequirement.ts')
    out=[]
    for i,line in enumerate(src.splitlines(),1):
        m=re.search(r"messageCode: '(Z\d\d)', fieldNumber: '(\d+)', page: (\d+),(?: market: '(\w+)',)? outcomes: \{([^}]*)\}",line)
        if m:
            oc=dict(re.findall(r"(\w+): '(\w+)'",m.group(5)))
            out.append({'line':i,'code':m.group(1),'field':m.group(2),'page':int(m.group(3)),'market':m.group(4),'outcomes':oc})
    return out
def subtypes():
    src=read('lib/ediel/rulebook/prodatSubtypeRegistry.ts')
    out={}
    for i,line in enumerate(src.splitlines(),1):
        m=re.search(r"subtype: '(\w+)',\s*transactionReasonCode: '(\w+)'.*allowedMessageCodes: \[([^\]]*)\](?:, bilateralOnlyFor: \[([^\]]*)\])?",line)
        if m:
            out[m.group(1)]={'line':i,'reason':m.group(2),'codes':re.findall(r"'(\w+)'",m.group(3)),'bilateral':re.findall(r"'(\w+)'",m.group(4) or '')}
    return out
if __name__=='__main__':
    print(json.dumps({'matrix':matrix(),'sub':subtype_reqs(),'subtypes':subtypes()},indent=0)[:3000])
    print(len(matrix()),len(subtype_reqs()),len(subtypes()))
