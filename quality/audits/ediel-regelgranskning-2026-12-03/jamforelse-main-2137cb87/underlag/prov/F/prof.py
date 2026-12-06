import gzip,json,collections,sys
P=[json.loads(l) for l in gzip.open(sys.argv[1],'rt',encoding='utf-8')]
print(len(P))
C=collections.Counter
print(C(p['sakerhet'] for p in P))
print(C(p.get('typ') for p in P))
print(C(p['meddelande'] for p in P).most_common(40))
print(C(p['variant'] for p in P).most_common(60))
print(C(p.get('flik') for p in P).most_common(100))
print(C(p['riktning'] for p in P))
print(C((p['giltig_fran'],p['giltig_till']) for p in P))
print(P[0].keys())
