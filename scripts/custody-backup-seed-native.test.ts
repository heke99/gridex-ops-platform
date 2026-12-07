// CUSTODY01.05 phase 1 (instance A). Run only through scripts/native-stack/custody-backup-restore.sh.
// A real synthetic tenant stores its signed contract PDF and Ediel transport originals through Storage HTTP
// (normal-switch fixture). The expected custody manifest (row and object hashes, no content) is written to
// e2e-artifacts/native/custody-expected.json for phase 2 on the restored instance B.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import nodemailer from 'nodemailer'
import { seedNormalSwitchNativeFixture, nativeSql as sql, literal } from '@/scripts/helpers/ediel-normal-switch-native-fixture'
import { supabaseService } from '@/lib/supabase/service'

it('CUSTODY01.05 seed: tenant rows and stored objects have a hash manifest', async () => {
  for (const [name, value] of Object.entries({ EDIEL_SHARED_MAILBOX_ADDRESS: 'synthetic@example.invalid', EDIEL_APP_DKIM_ENABLED: 'false', EMAIL_PROVIDER: 'resend', EDIEL_EMAIL_PROVIDER: 'strato', EDIEL_SMTP_FROM: 'synthetic@example.invalid', EDIEL_SMTP_USER: 'synthetic@example.invalid', EDIEL_SMTP_PASS: 'synthetic-only' })) vi.stubEnv(name, value)
  const f = await seedNormalSwitchNativeFixture({ provider: email => {
    vi.spyOn(nodemailer, 'createTransport').mockImplementation((() => ({ sendMail: async () => ({ accepted: [email], rejected: [], messageId: '<synthetic@example.invalid>', response: '250 synthetic' }) })) as unknown as typeof nodemailer.createTransport)
  } })
  const objects = sql<Array<{ bucket: string; name: string }>>(`SELECT coalesce(json_agg(json_build_object('bucket',bucket_id,'name',name) ORDER BY bucket_id,name),'[]') FROM storage.objects WHERE name LIKE ${literal(`%${f.companyId}%`)}`)
  expect(objects.length).toBeGreaterThan(0)
  const manifest = []
  for (const object of objects) {
    const read = await supabaseService.storage.from(object.bucket).download(object.name)
    expect(read.error).toBeNull()
    const bytes = Buffer.from(await read.data!.arrayBuffer())
    manifest.push({ ...object, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length })
  }
  const rows = sql<string>(`SELECT to_json(encode(sha256(convert_to(jsonb_build_object(
    'objects',(SELECT jsonb_agg(jsonb_build_object('id',id,'bucket',bucket_id,'name',name,'metadata',metadata) ORDER BY id) FROM storage.objects WHERE name LIKE ${literal(`%${f.companyId}%`)}),
    'documents',(SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM public.customer_contract_documents d WHERE company_id=${literal(f.companyId)}),
    'messages',(SELECT jsonb_agg(to_jsonb(m)-'updated_at' ORDER BY id) FROM public.ediel_messages m WHERE company_id=${literal(f.companyId)}),
    'contracts',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM public.customer_contracts c WHERE company_id=${literal(f.companyId)}))::text,'UTF8')),'hex'))`)
  mkdirSync('e2e-artifacts/native', { recursive: true })
  writeFileSync('e2e-artifacts/native/custody-expected.json', JSON.stringify({ companyId: f.companyId, rows, objects: manifest }), { mode: 0o600 })
})
