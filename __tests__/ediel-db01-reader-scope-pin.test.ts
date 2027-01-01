// The DB01 native workflow refuses a root whose reader scope (the reader
// functions, the five reader tables with their ACL, row security and POLICY
// objects, their schemas and default ACLs in supabase/schema.sql) is not the
// digest pinned for that exact schema capture in
// scripts/helpers/ediel-db01-reader-catalog.py. That check only ran in the
// native job, so a capture adopted with a copied digest failed first in CI
// (PR #1363: the ediel_messages SELECT policy is inside the scope). This test
// runs the same function on the committed capture.
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const python = `
import hashlib, importlib.util, json, pathlib, sys
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('reader_catalog', 'scripts/helpers/ediel-db01-reader-catalog.py')
module = importlib.util.module_from_spec(spec)
sys.argv = ['reader-catalog']
spec.loader.exec_module(module)
schema = pathlib.Path('supabase/schema.sql').read_bytes()
schema_sha256 = hashlib.sha256(schema).hexdigest()
print(json.dumps({
  'schema': schema_sha256,
  'listed': schema_sha256 in module.READER_SCOPE_BY_SCHEMA,
  'pinned': module.READER_SCOPE_BY_SCHEMA.get(schema_sha256, module.READER_SCOPE_SHA256),
  'actual': module.reader_scope_digest(schema.decode()),
}))
`

describe('DB01 reader scope pin for the committed schema capture', () => {
  it('pins the digest that reader_scope_digest computes for supabase/schema.sql', () => {
    const result = JSON.parse(execFileSync('python3', ['-c', python], { encoding: 'utf8', timeout: 60_000 })) as {
      schema: string; listed: boolean; pinned: string; actual: string
    }
    expect(result.listed, `schema ${result.schema} has no reader scope entry`).toBe(true)
    expect(result.actual).toBe(result.pinned)
  }, 90_000)
})

it('extracts the exact bound mail reader from pg_dump and rejects changes to its scope', () => {
  const script = String.raw`
import ast, json, pathlib, re, textwrap
text=__import__('runpy').run_path('scripts/ediel-db01/workflow_source.py')['read']()
lines=text.splitlines()
start=next(i for i,line in enumerate(lines) if 'cat > "$DB01_PRIVATE/qualify-current-guards.py"' in line)+1
end=next(i for i in range(start,len(lines)) if lines[i].strip()=='PY')
program=ast.parse(textwrap.dedent('\n'.join(lines[start:end])))
parse,=[n for n in program.body if isinstance(n,ast.FunctionDef) and n.name=='functions']
def fail(reason):raise ValueError(reason)
exec(compile(ast.Module(body=[parse],type_ignores=[]),'<DB01 reader>','exec'))
source="""CREATE FUNCTION public.gridex_read_manual_mail_v1(p_message_id uuid, p_company_id uuid, p_part integer) RETURNS jsonb
    LANGUAGE sql
    SET search_path TO 'pg_catalog'
    SET row_security TO 'on'
    RETURN (SELECT gridex_manual_mail_read.open_v1(m.id, gridex_read_manual_mail_v1.p_company_id, gridex_read_manual_mail_v1.p_part) AS open_v1 FROM public.manual_inbound_messages m WHERE (m.id = gridex_read_manual_mail_v1.p_message_id));"""
key=('public','FUNCTION','gridex_read_manual_mail_v1(uuid, uuid, integer)')
result=functions({key:source})['public.gridex_read_manual_mail_v1']
checks=[
 (key,source.replace('LANGUAGE sql','LANGUAGE sql SECURITY DEFINER')),
 (key,source.replace("row_security TO 'on'","row_security TO 'off'")),
 (key,source.replace("search_path TO 'pg_catalog'","search_path TO 'public'")),
 (key,source.replace('p_part integer','p_part bigint')),
 (key,source.replace('open_v1(m.id','open_v2(m.id')),
 (key,source.replace('gridex_read_manual_mail_v1.p_company_id','NULL')),
 (key,source.replace('gridex_read_manual_mail_v1.p_part','NULL')),
 (key,source.replace('m.id = ','m.id <> ')),
 (key,source.replace('FROM public.manual_inbound_messages','FROM public.ediel_messages')),
 (key,source+' SELECT 1;'),
 (key,source.split('RETURN')[0]+'AS $$SELECT NULL$$;'),
 (('other','FUNCTION',key[2]),source),
 (('public','FUNCTION','other(uuid, uuid, integer)'),source.replace('gridex_read_manual_mail_v1','other')),
]
for identity,query in checks:
    try:functions({identity:query})
    except ValueError as exc:
        if str(exc).startswith('unparsed current function: '):continue
        raise
    raise AssertionError('unexpected function accepted: '+repr(identity))
print(json.dumps(result))
`
  const parsed = JSON.parse(execFileSync('python3', ['-c', script], { encoding: 'utf8' }))
  expect(parsed).toEqual([[
    ['public', 'FUNCTION', 'gridex_read_manual_mail_v1(uuid, uuid, integer)'],
    'p_message_id uuid, p_company_id uuid, p_part integer',
    'RETURN (SELECT gridex_manual_mail_read.open_v1(m.id, gridex_read_manual_mail_v1.p_company_id, gridex_read_manual_mail_v1.p_part) AS open_v1 FROM public.manual_inbound_messages m WHERE (m.id = gridex_read_manual_mail_v1.p_message_id))',
  ]])
})
