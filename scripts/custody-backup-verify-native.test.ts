// CUSTODY01.05 phase 2 (instance B, restored from A's online base backup and storage archive).
// Run only through scripts/native-stack/custody-backup-restore.sh, which writes the restore mode to
// /harness/custody-phase.txt: 'no-xattrs' (file bytes without storage attributes) or 'full'.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { nativeSql as sql, literal } from '@/scripts/helpers/ediel-normal-switch-native-fixture'
import { supabaseService } from '@/lib/supabase/service'

type Expected = { companyId: string; rows: string; objects: Array<{ bucket: string; name: string; sha256: string; size: number }> }

it('CUSTODY01.05 restore: rows equal; objects readable with identical bytes only with storage attributes', async () => {
  const phase = readFileSync('/harness/custody-phase.txt', 'utf8').trim()
  const expected = JSON.parse(readFileSync('e2e-artifacts/native/custody-expected.json', 'utf8')) as Expected
  const rows = sql<string>(`SELECT to_json(encode(sha256(convert_to(jsonb_build_object(
    'objects',(SELECT jsonb_agg(jsonb_build_object('id',id,'bucket',bucket_id,'name',name,'metadata',metadata) ORDER BY id) FROM storage.objects WHERE name LIKE ${literal(`%${expected.companyId}%`)}),
    'documents',(SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM public.customer_contract_documents d WHERE company_id=${literal(expected.companyId)}),
    'messages',(SELECT jsonb_agg(to_jsonb(m)-'updated_at' ORDER BY id) FROM public.ediel_messages m WHERE company_id=${literal(expected.companyId)}),
    'contracts',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM public.customer_contracts c WHERE company_id=${literal(expected.companyId)}))::text,'UTF8')),'hex'))`)
  expect(rows).toBe(expected.rows)
  for (const object of expected.objects) {
    const read = await supabaseService.storage.from(object.bucket).download(object.name)
    if (phase === 'no-xattrs') {
      expect(read.error, object.name).not.toBeNull()
      continue
    }
    expect(phase).toBe('full')
    expect(read.error, object.name).toBeNull()
    const bytes = Buffer.from(await read.data!.arrayBuffer())
    expect({ sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }).toEqual({ sha256: object.sha256, size: object.size })
  }
})
