import gzip,json,re
P=[json.loads(l) for l in gzip.open('<JMF>/omrade_C1.jsonl.gz','rt')]
norm={'R':'R','D':'D','O':'O','UTELÄMNA':'-','–':'-','-':'-','D-FALSKT':'D','O-OM-MÖJLIGT':'O','O-VILLKORAT':'O','ANVÄND REGISTER 1':'REG1'}
RX=re.compile(r'Fält (\d+|[A-Za-zÅÄÖåäö]+) (?:\([^)]*\) )?(?:i (Z\w+?)(?:-Z\d+)?)?: ([^;.]+)[;.]')
def parse(p):
  m=RX.match(p['regel'] or '')
  if not m: return None
  fn,var,st=m.groups()
  var=var or (p['variant'] or p['meddelande'])
  s=norm.get(st.strip())
  if s is None: return None
  return fn,var,s,st.strip()
