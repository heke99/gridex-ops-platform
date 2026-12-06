import csv,gzip,json,sys,collections
csv.field_size_limit(10**9)
J='<JMF>'
BAD={'FEL','FEL (KÄLLA)','FEL MOT BESLUT','AVVIKELSE MOT GRIDEX-KRAV','SAKNAS I KODEN'}
def load(X):
    M={}
    for l in gzip.open(f'{J}/omrade_{X}.jsonl.gz','rt',encoding='utf-8'):
        d=json.loads(l); M[d['id']]=d
    U=[]
    with open(f'{J}/ut_{X}.tsv',encoding='utf-8') as f:
        r=csv.DictReader(f,delimiter='\t',quoting=csv.QUOTE_NONE)
        for row in r: U.append(row)
    return M,U
