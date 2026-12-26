import json,pathlib
D=json.load(open('/tmp/claude-0/s/331777612719/scratchpad/db01-15b.json'))
def once(t,a,b): assert t.count(a)==1,(a[:100],t.count(a)); return t.replace(a,b)
def ts(rows): return '['+''.join('\n      ['+', '.join("'"+x+"'" for x in r)+'],' for r in rows)+'\n    ]'
p=pathlib.Path('__tests__/ediel-db01-current-write-api-observation.test.ts'); t=p.read_text(); NEW=tuple(D['NEW'])
t=once(t,"   's44WriterUnchanged':s44['names']==s43['names'] and s44['acl']==s43['acl'] and s44['definitions']==s43['definitions'],\n",
"""   's44WriterNamesAdded':[sorted(set(s44['names'])-set(s43['names'])),sorted(set(s43['names'])-set(s44['names'])),len(s44['names'])],
   's44WriterAclChanged':[list(k) for k in sorted(set(s44['acl'])|set(s43['acl'])) if s44['acl'].get(k)!=s43['acl'].get(k)],
   's44WriterDefinitionsChanged':[list(d['identity']) for d in s44['definitions'] if d not in s43['definitions']],
""")
W=sorted([tuple(k) for k in D['WRITER']]+[NEW],key=lambda k:k[0]+'.'+k[2].split('(')[0])
t=once(t,"    s44WriterUnchanged: true,\n    s44WriterProfileCheck: { canonical: true, delta: {} },\n",
f"""    s44WriterNamesAdded: [['gridex_received_sources.z02_readable_wire_v1'], [], 260],
    s44WriterAclChanged: [['gridex_received_sources', 'ACL', 'FUNCTION z02_readable_wire_v1(p_raw text)']],
    s44WriterDefinitionsChanged: {ts(W)},
    // The preimage is projected row by row from DB01 run 51314022373, see the workflow profile.
    s44WriterProfileCheck: {{ canonical: true, delta: {{ function_count: 260,
      canonical_definitions_sha256: '{D['CANON']}',
      before_catalog_sha256: '{D['NP']}',
    }} }},
""")
p.write_text(t)
