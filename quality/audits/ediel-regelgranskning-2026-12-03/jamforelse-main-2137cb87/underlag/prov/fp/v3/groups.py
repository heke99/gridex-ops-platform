import sys,collections
sys.path.insert(0,'fp/v3')
from load import *
a=sys.argv[1]
M,U=load(a)
c=collections.Counter()
for d in U:
    if d['utfall'] in BAD:
        p=M[d['id']]
        is27 = p['giltig_fran']>='2027-04-01'
        key=(d['utfall'],'27A' if is27 else d['motivering'][:90])
        c[key]+=1
for k,v in sorted(c.items(),key=lambda x:-x[1]): print(v,k)
