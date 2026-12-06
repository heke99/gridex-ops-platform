import gzip,json,csv,sys,collections
J='<JMF>/'
BAD={'FEL','FEL (KÄLLA)','FEL MOT BESLUT','AVVIKELSE MOT GRIDEX-KRAV','SAKNAS I KODEN'}
def load(a):
    M={}
    for l in gzip.open(J+f'omrade_{a}.jsonl.gz','rt'):
        p=json.loads(l); M[p['id']]=p
    U=[]
    with open(J+f'ut_{a}.tsv') as f:
        r=csv.reader(f,delimiter='\t',quoting=csv.QUOTE_NONE)
        h=next(r)
        for row in r:
            d=dict(zip(h,row)); U.append(d)
    return M,U
