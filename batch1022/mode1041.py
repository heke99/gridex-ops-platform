from pathlib import Path as P
s=P('settings_run.py').read_text()
def swap(a,b):
 global s
 assert s.count(a)==1,a
 s=s.replace(a,b)
swap("fast1034/defs.tsv","batch1041/defs.tsv")
swap("len(expected_bodies)==16","len(expected_bodies)==17")
swap('receipt1033/scripts/sql','batch1041/scripts/sql')
swap('3c4c6c0e1fea4a87231eeabe05568ab243d0fee9fc475279b53dff388486d9b9','42c7e1ed4aa664f47ae9c66e30b244686776fdf2daf59b02dc4225b94936972c')
swap('privateFunctions=13','privateFunctions=17')
swap("        for label,text in patches:", """        preflight=query('migration prerequisites',pin(j/'verify1040/preflight.sql','a8c73dd6862e69317a69a22465781c9bed913c99d804c8388473664effb345af').decode())
        log('preflight',preflight)
        assert [x.split('|')[1:4] for x in preflight.splitlines()]==[['9','0','0'],['16','0','0']]
        for label,text in patches:""")
swap("        query('profiling',", """        assert query('48 cases write binding',pin(j/'binding1041/compare.sql','6c5477eb0311809d5e8c063bfa019e5f7e52c460afb65690e5cafadabc0cdb0f').decode())=='48|5|43'
        log('PASS binding 48 cases included, 5 allowed 43 refused')
        query('profiling',""")
P('final1041.py').write_text(s)
P('final1041.sh').write_text(P('settings.sh').read_text().replace('settings_run.py','final1041.py'))
