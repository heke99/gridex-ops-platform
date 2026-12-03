import openpyxl,re,json,sys
X=sys.argv[1]  # sökväg till 'Uppgifter i PRODAT 26-A' (xlsx)
TS='lib/ediel/prodat/prodat26AFieldMatrix.ts'
REG='docs/ediel/masterplan-v2/registers/prodat_fields.json'
codes=['Z01','Z02','Z03','Z04','Z05','Z06','Z08','Z09','Z10','Z13','Z14','Z15','Z18']
ws=openpyxl.load_workbook(X).active
xl={}; xlname={}; order=[]
for r in ws.iter_rows(min_row=2,values_only=True):
    f=r[0]
    cells=[ (str(c).strip() if c is not None else '') for c in r[3:16]]
    if f is None:
        if any(cells): print('ROW without field no but cells:',r[:16])
        continue
    f=str(f).strip()
    cells=[c.replace('–','-').replace('−','-') for c in cells]
    if f in xl: print('DUP field in excel',f)
    xl[f]=cells; xlname[f]=(r[1],r[2]); order.append(f)
src=open(TS).read()
ts={}
for m in re.finditer(r"\{fieldNumber:'(\d+)'.*?fieldKey:'([^']+)'.*?requirements:\[([^\]]+)\]\}",src):
    req=[x.strip().strip("'") for x in m.group(3).split(',')]
    if m.group(1) in ts: print('DUP field in TS',m.group(1))
    ts[m.group(1)]=(m.group(2),req)
print('excel fields',len(xl),'ts fields',len(ts))
print('only excel:',[ (f,xlname[f]) for f in xl if f not in ts])
print('only ts:',[ (f,ts[f][0]) for f in ts if f not in xl])
n=0
for f in order:
    if f not in ts: continue
    for i,c in enumerate(codes):
        if xl[f][i]!=ts[f][1][i]:
            n+=1; print('DIFF field',f,ts[f][0],c,'excel=',repr(xl[f][i]),'code=',repr(ts[f][1][i]))
print('cells compared',sum(1 for f in order if f in ts)*13,'diffs',n)
try:
    reg=json.load(open(REG))
    rows=reg if isinstance(reg,list) else reg.get('fields') or reg.get('rows') or reg
    print('register type',type(rows), (list(rows[0].keys()) if isinstance(rows,list) else list(rows.keys())[:10]))
except Exception as e: print('reg err',e)
print(json.dumps(rows[13],ensure_ascii=False)[:600])
n2=0;seen=set()
for r in rows:
    f=str(r['field']); u=r['usage']
    if f not in xl: print('register-only',f); continue
    seen.add(f)
    vals=[u.get(c) if isinstance(u,dict) else u[i] for i,c in enumerate(codes)]
    for i,c in enumerate(codes):
        if vals[i]!=xl[f][i]: n2+=1; print('REGDIFF',f,c,'excel',xl[f][i],'register',vals[i])
print('register rows',len(rows),'diffs',n2,'missing in register',[f for f in xl if f not in seen])
