from pathlib import Path as P
import hashlib
def read(name,h):
 b=P(name).read_bytes();assert hashlib.sha256(b).hexdigest()==h
 return b.decode()
a=read('../pg1127/profile.py','3f70a5547222dde8870048c58c5cbea3ec8adaaf72f1ce8b0826278d8b4568d7').replace('/las337/pg1127','/las337/receipt1134')
b=read('../batch1022/final1045.py','145f30e0c76f725f2415ea62ab12b24c5915971eb9eb5445045460fdaea29d93')
def take(i,z):return ''.join(b.splitlines(True)[i-1:z])
s=take(25,41)+take(62,105)
a=a.replace('def image(tables):',s+'def image(tables):')
digest=hashlib.sha256(P('read.sql').read_bytes()).hexdigest()
t="""        query('detached receipt sample at 79276','create database case_positive template postgres;')
        db='case_positive'
"""+take(141,145)+"""        def check_receipt(stage,want,raw_hash=None,mutation=None):
            h=raw_hash or sha(raw)
            sql=pin(area/'read.sql','"""+digest+"""').decode().replace('__SHA256__',h)
            if mutation:
                old,new=mutation
                assert sql.count(old)==1
                sql=sql.replace(old,new)
            got=query('read only '+stage,sql)
            log('readback',stage,got)
            assert got==want,(got,want)
        try:
"""+take(186,280)+"""
            check_receipt('applied','1|1|1|1|1|1')
            check_receipt('other source','0|0|0|0|0|0','0'*64)
            for i,k in enumerate(['previewId','decisionId','planId','bindingSha256','recordsSha256','importRunId']):
                check_receipt('wrong '+k,'1|1|1|1|1|0',mutation=("l.metadata->>'"+k+"'", "l.metadata->>'other_"+k+"'"))
            invariant('readback','1|1|1|1|1|1')
        finally:
            db='postgres'
"""
for marker,info in [("assert query('existing synthetic EL actors',seed())",('no file','0|0|0|0|0|0')),("follow=args+",('preview only','1|0|0|0|0|0')),("invariant('confirm','1|1|1|1|0|0')",None)]:
 if info:t=t.replace('            '+marker,'            check_receipt'+str(info)+'\n            '+marker)
 else:t=t.replace(marker,marker+"\n            check_receipt('decision only','1|1|1|0|0|0')")
a=a.replace("        register_before=query('A prior queues'",t+"        register_before=query('A prior queues'")
assert 'detached receipt sample' in a
compile(a,'profile.py','exec')
P('profile.py').open('x').write(a)
