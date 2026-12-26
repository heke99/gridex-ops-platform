python3 ../bin/db01-s15-prov.py | tail -1
python3 - <<'X'
t=open('__tests__/ediel-db01-native-source-basis.test.ts').read()
i=t.index("it('pins the ACK selector and exact Z04 UTC setting by schema"); u=t[i:t.index("`\n  // The pins are longer",i)]
open('../sim15/pin.py','w').write(u[u.index('String.raw`')+11:])
X
PYTHONDONTWRITEBYTECODE=1 python3 - < ../sim15/pin.py > ../sim15/pin.out 2>&1; echo slut $?; tail -5 ../sim15/pin.out|cut -c1-500
l=$(grep -oP '"<stdin>", line \K\d+' ../sim15/pin.out|tail -1); [ -n "$l" ] && sed -n ${l}p ../sim15/pin.py|cut -c1-500
