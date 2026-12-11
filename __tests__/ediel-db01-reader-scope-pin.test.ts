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
