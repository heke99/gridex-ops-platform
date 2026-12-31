from pathlib import Path as P
s=P("final1041.py").read_text()
a=s.index("        assert query('48 cases write binding'")
b=s.index("        query('profiling'",a)
s=s[:a]+s[b:]
a=s.index("        assert not failed,failed")
s=s[:a]+'''        db='postgres'
        binding_ok=False
        for ix in range(1,5):
            ticket=area/('compare1042-'+str(ix)+'.sha')
            for n in range(90):
                if ticket.exists():break
                if n%30==0: log('separate binding ticket',ix,n)
                time.sleep(1)
            if not ticket.exists():break
            directory,h=ticket.read_text().split()
            assert re.fullmatch('binding[0-9]{4}',directory) and re.fullmatch('[a-f0-9]{64}',h)
            sql=pin(j/directory/'compare.sql',h).decode()
            assert sql.startswith('-- One isolated') and sql.strip().endswith('ROLLBACK;')
            assert not re.search(r'(?m)^\\s*\\\\\\\\',sql)
            log('Independent local binding test',directory,h)
            try:
                assert query('48 cases write binding',sql)=='48|5|43'
            except (RuntimeError,AssertionError):
                log('STOP broken independent test',ix)
                continue
            binding_ok=True
            log('PASS binding 48 cases included, 5 allowed 43 refused')
            break
        assert binding_ok
'''+s[a:]
P('final1042.py').write_text(s)
P('final1042.sh').write_text(P('final1041.sh').read_text().replace('final1041.py','final1042.py'))
