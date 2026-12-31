from pathlib import Path as P
s=P('final1042.py').read_text()
def swap(a,b,n=1):
 global s
 assert s.count(a)==n,a
 s=s.replace(a,b)
swap("batch1041/defs.tsv","batch1045/defs.tsv")
swap("len(expected_bodies)==17","len(expected_bodies)==19")
swap("batch1041/scripts/sql","batch1045/scripts/sql")
swap("42c7e1ed4aa664f47ae9c66e30b244686776fdf2daf59b02dc4225b94936972c","6fd800690ce038c9bcb0ee20ac9341fc79346b6ecf50937ef64353709f170d6e")
swap('privateFunctions=17','privateFunctions=19')
swap("        for label,text in patches:", """        assert query('same checked O6.3 view and grants',pin(j/'active1044/preflight.sql','3b0dcc06460a18ef1a5bcf617e1b21681d447499650bde3a881f16a505d4879c').decode())=='9360|3d20f5cfe8a48b1c3eea8379c73e0f1ea69e9e861936e1165886744b2f63c35d|{security_invoker=true}|t'
        for label,text in patches:""")
s='\n'.join(l+'\n'+l.split('assert')[0]+"""assert query('O6.3 full row comparison',pin(j/'active1044/compare.sql','a97c50bfd13e6740960ccf8a699f8bea0b72d45c07327e60ca77d61ead32c4f7').decode())=='339|173|0|0|0|0'""" if 'same 3 helpers + ACL' in l else l for l in s.split('\n'))
P('final1045.py').write_text(s)
P('final1045.sh').write_text(P('final1042.sh').read_text().replace('final1042.py','final1045.py'))
