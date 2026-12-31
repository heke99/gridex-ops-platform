from pathlib import Path as P
import hashlib,sys
sha=lambda v:hashlib.sha256(v.encode()).hexdigest()
s=P('paired.py').read_text()
assert sha(s)=='ec2becd58e376268fdbbfe203e4ee5313e4f48d7972bf428cff2319d629108ff'
def swap(x,y):
 global s
 assert s.count(x)==1,x
 s=s.replace(x,y)
source=sys.argv[1]
assert source in ('fast1034','batch1030','joint1035')
count=13 if source=='batch1030' else 16
swap("j/'batch1030/defs.tsv'","j/'"+source+"/defs.tsv'")
swap("assert len(expected_bodies)==13","assert len(expected_bodies)=="+str(count))
swap("        query('profiling',", """        receipt=json.loads(query('owner identities and ACL',pin(j/'receipt1033/scripts/sql/ediel-registry-owner-baseline.sql','3c4c6c0e1fea4a87231eeabe05568ab243d0fee9fc475279b53dff388486d9b9').decode()))
        assert receipt==dict(pgMajor=17,readOnly=True,privateFunctions=13,entryPoints=3,xmlCases=12,identityCases=11,roleCases=14)
        log('PASS owner identities and ACL',receipt)
        query('profiling',""")
swap("        query('make two isolated copies of one schema','create database case_negative template postgres; create database case_positive template postgres;')", """        query('same schema for XML and A','create database case_negative template postgres; create database case_positive template postgres; create database package_a template postgres;')
        db='package_a'
        register_before=query('A prior queues',counts(queues))
        assert register_before=='0|0|0|0|0|0'
        migrations=pin(j/'renumber1033/params','ed373153b33abc6111d05a86e50716e0d321fb97218002d0868782ee7c0c7564').decode().split()
        assert len(migrations)==19
        try:
            for n,migration in enumerate(migrations,79277):
                full,h=migration.split('@')
                assert re.fullmatch('renumber1033/202701206'+str(n)+'_[a-z0-9_]+[.]sql',full),full
                patch=pin(j/full,h).decode()
                assert not re.search(r'(?m)^\\s*\\\\\\\\',patch)
                query('package A local only '+str(n),patch)
            assert query('A after queues',counts(queues))==register_before
            log('PASS 19 package A migrations on top of full registry stack, queues empty')
            fail_a=False
        except (RuntimeError,AssertionError) as e:
            fail_a=True;log('failed A',str(e)[:114])
""")
swap('        failed=[]',"        failed=['package_a'] if fail_a else []")
swap("-c pg_stat_statements.track=all -c pg_stat_statements.track_planning=on","-c pg_stat_statements.track=all -c pg_stat_statements.track_planning=off")
compile(s,'package_run.py','exec')
P('package_run.py').write_text(s)
P('package.sh').write_text(P('both.sh').read_text().replace('dual.py','package_run.py'))
print(sha(s))
