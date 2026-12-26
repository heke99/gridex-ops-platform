exec(open('/tmp/claude-0/s/331777612719/scratchpad/bin/fn15.py').read())
import sys
for a in sys.argv[1:]:
    for k in n:
        if k[1]=='FUNCTION' and k[2].split('(')[0]==a:
            if o.get(k) and o[k]!=n[k]: print('##ÄNDRAD',k); print('\n'.join(l for l in difflib.unified_diff(o[k].split('\n'),n[k].split('\n'),lineterm='',n=2)))
            elif k not in o: print('##NY',k); print(n[k])
            else: print('##LIKA',k)
            for q in n:
                if q[0]==k[0] and q[1]=='ACL' and q[2].startswith('FUNCTION '+a+'('): print('ACL',n[q].replace('\n',' '))
