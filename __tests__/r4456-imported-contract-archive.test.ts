// 24.2b, befintliga inskannade original i två provbolag. Endast Storage är simulerat.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createHmac, randomBytes } from 'node:crypto'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'
import { seed, uid } from './helpers/newBusinessGateDatabase'
import { loadRetentionCatalogs, sha256 } from './helpers/registeredSupplyBasisFixture'
import { minimalPdf } from './helpers/minimalPdf'
import { applyForwardMigration, isCaptured, topLevelStatements } from './helpers/forwardMigration'

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore, headers: async () => new Headers() }))
const stack = createNativeRestStack()
const original = 'customer-documents'
const archive = 'customer-contract-documents'
const files = new Map<string, Buffer>()
const uploads: string[] = []
let interrupt = ''
let replaceDuringRead = ''
const MiB = 1024 * 1024
const sizes = new Map([[21, 1.9], [22, 2.1], [7, 9.9], [23, 10]])
function paddedPdf(n: number, size: number) {
  const pdf = minimalPdf('Provavtal ' + n)
  // Whitespace before startxref leaves the cross-reference offsets intact.
  const split = pdf.lastIndexOf('startxref')
  const bytes = Buffer.alloc(Math.round(size * MiB), 32)
  pdf.copy(bytes, 0, 0, split)
  pdf.copy(bytes, bytes.length - (pdf.length - split), split)
  return bytes
}
function sample(n: number) {
  const other = n === 10 || n === 11
  const companyId = uid(other ? 2 : 1), actorUserId = uid(other ? 12 : 11)
  const customerId = uid(n + 50), contractId = uid(n + 100), documentId = uid(n + 150), sourceId = uid(n + 200)
  const size = sizes.get(n)
  const bytes = size ? paddedPdf(n, size) : minimalPdf('Provavtal ' + n)
  const hash = sha256(bytes)
  const source = n === 7 ? 'companies/' + companyId + '/customers/' + customerId + '/complete_agreement/avtal.pdf'
    : customerId + '/customer/complete_agreement/avtal.pdf'
  const path = companyId + '/' + contractId + '/signed-contract-' + hash + '.pdf'
  return { companyId, actorUserId, customerId, contractId, documentId, sourceId, source, path, hash, bytes }
}
const a = sample(1), b = sample(10)
const reviewer = uid(990)
const query = async <T>(sql: string, args: unknown[] = []) => (await stack.db().query<T>(sql, args)).rows
async function store(bucket: string, path: string, bytes: Buffer) {
  await query("insert into storage.objects(bucket_id,name,metadata) values($1,$2,jsonb_build_object('size',$3::int,'mimetype','application/pdf'))",
    [bucket, path, bytes.length])
  files.set(bucket + '/' + path, Buffer.from(bytes))
}

beforeAll(async () => {
  await stack.start(async db => {
    await loadRetentionCatalogs(db)
    await seedTwoTenants(db, { companyA: a.companyId, adminA: a.actorUserId, companyB: b.companyId, adminB: b.actorUserId },
      ['contracts.create', 'contracts.write', 'contracts.read', 'customers.read', 'customers.write', 'documents.read',
        'ediel.retention.contract_pdf', 'ediel.retention.submit', 'ediel.retention.purge', 'ediel.retention.review'])
    await seed(db, `
      insert into auth.users(id,email_confirmed_at) values ('${reviewer}',now());
      insert into user_profiles(id,user_status) values ('${reviewer}','active');
      insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values ('${a.companyId}','${reviewer}','admin','active',true,now());
      insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
        select '${reviewer}','${a.companyId}',id,key,'allow','active',true from permissions
          where key in ('ediel.retention.review','ediel.retention.contract_pdf');
      update companies set lifecycle_status='active', is_active=true;
      insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
        values ('customer-documents','customer-documents',false,52428800,array['application/pdf']),
          ('customer-contract-documents','customer-contract-documents',false,10485760,array['application/pdf']);
      insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where t.tgname='e035_process_after_write' on conflict do nothing;`)
    for (const n of [1, 10, 2, 3, 4, 5, 6, 8, 11, ...sizes.keys()]) {
      const t = sample(n)
      const signature = JSON.stringify({
        schema: 'gridex_imported_signed_contract_v1', signing_method: 'imported_signed_document',
        company_id: t.companyId, customer_id: t.customerId, contract_id: t.contractId,
        signed_contract_document_id: t.documentId, signed_document_sha256: t.hash,
        source_authorization_document_id: t.sourceId, imported_by: t.actorUserId,
      })
      await seed(db, `
        insert into customers(id,company_id,customer_number) values ('${t.customerId}','${t.companyId}','K-${t.customerId}');
        insert into customer_contracts(id,company_id,customer_id,status,signed_at,document_sha256,signature_snapshot,signature_snapshot_sha256)
          values ('${t.contractId}','${t.companyId}','${t.customerId}','signed',now(),'${t.hash}','${signature}',
            encode(sha256(convert_to(('${signature}'::jsonb)::text,'UTF8')),'hex'));
        insert into customer_authorization_documents(id,company_id,customer_id,customer_contract_id,document_type,status,mime_type,
          storage_bucket,file_path,file_checksum,file_size_bytes,created_by,metadata)
          values ('${t.sourceId}','${t.companyId}','${t.customerId}','${t.contractId}','complete_agreement','active','application/pdf',
            'customer-documents','${t.source}','${t.hash}',${t.bytes.length},'${t.actorUserId}','{"source":"customer_intake","documentRole":"signed_agreement"}');
        insert into customer_contract_documents(id,company_id,customer_contract_id,document_type,document_sha256,storage_bucket,storage_path,verified_at,generation_snapshot)
          values ('${t.documentId}','${t.companyId}','${t.contractId}','signed_contract_pdf','${t.hash}','customer-documents','${t.source}',now(),
            '{"schema":"gridex_imported_signed_contract_document_v1","authorization_document_id":"${t.sourceId}","customer_id":"${t.customerId}","contract_id":"${t.contractId}","document_sha256":"${t.hash}"}');`)
      await store(original, t.source, t.bytes)
    }
    // Platform-owned Storage policies/triggers are outside schema.sql.
    await db.exec(`
      create function storage.operation() returns text language sql stable as $$
        select current_setting('storage.operation', true) $$;
      grant usage on schema storage to authenticated;
      grant select,delete on storage.objects to authenticated;
      alter table storage.objects enable row level security;
      create trigger contract_retention_storage_guard before insert or update or delete on storage.objects
        for each row execute function gridex_ediel_retention.contract_storage_guard_v1();
      create policy contract_qualified_retention_storage_delete on storage.objects for delete to authenticated
        using (bucket_id='customer-contract-documents' and exists (select from public.ediel_contract_retention_storage_target_v1(objects.name)));
      create policy contract_qualified_retention_storage_delete_visibility on storage.objects for select to authenticated
        using (bucket_id='customer-contract-documents' and storage.operation()='storage.object.delete_many'
         and exists (select from public.ediel_contract_retention_storage_target_v1(objects.name)));
    `)
    const archive = '20270120633001_imported_contract_pdf_archive.sql'
    await applyForwardMigration(db, archive)
    if (isCaptured(archive)) {
      // schema.sql saknar regler och triggrar på storage.objects. De tas oförändrade ur migreringen.
      const guards = topLevelStatements(readFileSync('supabase/migrations/' + archive, 'utf8'))
        .filter(statement => /^create (policy|trigger) [\s\S]*? on storage\.objects\b/.test(statement))
      expect(guards).toHaveLength(4)
      await db.exec(guards.join('\n'))
    }
    await db.exec('analyze')
  })
  const { supabaseService } = await import('@/lib/supabase/service')
  vi.spyOn(supabaseService.storage, 'from').mockImplementation(bucket => ({
    upload: async (path: string, file: Buffer | Blob, options: { upsert: boolean; contentType: string }) => {
      expect(options.upsert).toBe(false)
      const bytes = file instanceof Blob ? Buffer.from(await file.arrayBuffer()) : file
      const accepted = await query('select id from storage.buckets where id=$1 and public=false and $2 <= file_size_limit and $3=any(allowed_mime_types)',
        [bucket, bytes.length, options.contentType])
      if (accepted.length !== 1) throw Error('Lagringsplatsen avvisade filen')
      uploads.push(path)
      if (files.has(bucket + '/' + path)) return { data: null, error: { statusCode: '409', message: 'Already exists' } }
      await store(bucket, path, bytes)
      return { data: { path }, error: null }
    },
    download: async (path: string) => {
      if (interrupt === path) throw Error('Avbruten hämtning')
      if (replaceDuringRead === path) {
        await query("update storage.objects set updated_at = updated_at + interval '1 minute' where name=$1 and bucket_id=$2", [path, bucket])
      }
      const bytes = files.get(bucket + '/' + path)
      return bytes ? { data: new Blob([new Uint8Array(bytes)]), error: null } : { data: null, error: { statusCode: '404', message: 'Not found' } }
    },
  }) as unknown as ReturnType<typeof supabaseService.storage.from>)
}, 300000)
afterAll(async () => {
  vi.restoreAllMocks()
  await stack.stop()
  expect(stack.unsupported).toEqual([])
})

it('kan öppna en verifierad arkivkopia av det signerade avtalet utan att originalfilen ändras', async () => {
  const { getCustomerContractDocumentById, downloadAndVerifyCustomerContractDocument } = await import('@/lib/customer-contracts/documents')
  const { archiveImportedContractPdf } = await import('@/lib/customer-contracts/importedContractArchive')
  await archiveImportedContractPdf(a)
  const document = await getCustomerContractDocumentById(a.documentId)
  expect(document?.storage_path).toBe(a.path)
  expect(await downloadAndVerifyCustomerContractDocument(document!)).toEqual(a.bytes)
  expect(files.get(archive + '/' + a.path)).toEqual(a.bytes)
  expect(files.get(original + '/' + a.source)).toEqual(a.bytes)
})

const evidence = async (item: ReturnType<typeof sample>) => (await query<{
  verified: Date | null; stamped: Date | null; source: string | null; path: string | null; size: number | null
}>(`select p.verified_at as verified,d.archived_at as stamped,d.storage_path as source,
         p.archive_path as path,p.byte_length::int as size
    from customer_contract_documents d left join gridex_contract_archive.imported_pdf_proofs p on p.document_id = d.id
    where d.id = $1`, [item.documentId]))[0]

it.each([...sizes])('arkiverar och hämtar inskannat avtal %i på %f MiB', async (n, size) => {
  const item = sample(n)
  const { getCustomerContractDocumentById, downloadAndVerifyCustomerContractDocument } = await import('@/lib/customer-contracts/documents')
  const { archiveImportedContractPdf } = await import('@/lib/customer-contracts/importedContractArchive')
  const start = performance.now()
  const before = process.memoryUsage()
  let peak = before.arrayBuffers
  const interval = setInterval(() => { peak = Math.max(peak, process.memoryUsage().arrayBuffers) }, 5)
  try {
    await archiveImportedContractPdf(item)
    const archived = performance.now()
    const doc = await getCustomerContractDocumentById(item.documentId)
    const restored = await downloadAndVerifyCustomerContractDocument(doc!)
    const elapsed = Math.round(performance.now() - archived)
    peak = Math.max(peak, process.memoryUsage().arrayBuffers)
    console.info(`Avtal ${size} MiB, kopiering och kontroll ${Math.round(archived - start)} ms, läsning ${elapsed} ms, ökade buffertar högst observerat ${Math.ceil((peak - before.arrayBuffers) / MiB)} MiB`)
    expect(restored.equals(item.bytes)).toBe(true)
    expect(files.get(original + '/' + item.source)?.equals(item.bytes)).toBe(true)
    expect(files.get(archive + '/' + item.path)?.equals(item.bytes)).toBe(true)
    expect(await evidence(item)).toMatchObject({ size: item.bytes.length, source: item.source, path: item.path })
    expect(uploads.filter(p => p === item.path)).toHaveLength(1)
  } finally {
    clearInterval(interval)
  }
})

it('nekar 10,1 MiB redan före registrering, samtycke eller lagring', async () => {
  const { importSignedAgreementForContract } = await import('@/lib/customer-contracts/importSignedAgreement')
  const { validateSignedAgreementFile } = await import('@/lib/customer-contracts/signingMethod')
  const file = new File([new Uint8Array(paddedPdf(31, 10.1))], 'avtal.pdf', { type: 'application/pdf' })
  expect(validateSignedAgreementFile(file)).toMatch(/högst 10 MiB/)
  const before = stack.calls.length, stored = files.size
  await expect(importSignedAgreementForContract({
    companyId: a.companyId, customerId: a.customerId, contractId: a.contractId, actorUserId: a.actorUserId,
    file, siteId: null, meteringPointId: null, declaredSignedDate: null, dynamicPriceConsentConfirmed: false,
  })).rejects.toThrow(/högst 10 MiB/)
  expect(stack.calls.slice(before)).toEqual([])
  expect(files.size).toBe(stored)
})

it('behåller två MiB som gräns för andra signerade PDF-filer', async () => {
  const item = sample(33), bytes = paddedPdf(33, 2.1), hash = sha256(bytes)
  const path = item.companyId + '/' + item.contractId + '/signed-contract-' + hash + '.pdf'
  await seed(stack.db(), `
    insert into customers(id,company_id,customer_number) values ('${item.customerId}','${item.companyId}','K-Digital');
    insert into customer_contracts(id,company_id,customer_id,status,signed_at,document_sha256)
      values ('${item.contractId}','${item.companyId}','${item.customerId}','signed',now(),'${hash}');
    insert into customer_contract_documents(id,company_id,customer_contract_id,document_type,document_sha256,storage_bucket,storage_path,verified_at,archived_at)
      values ('${item.documentId}','${item.companyId}','${item.contractId}','signed_contract_pdf','${hash}',
        'customer-contract-documents','${path}',now(),now())`)
  await store(archive, path, bytes)
  await expect(query("select gridex_ediel_retention.record_basis_v1($1,'contract_signed_pdf_bytes',$2)", [item.companyId, item.documentId]))
    .rejects.toThrow('retention_actual_signed_pdf_byte_length_required')
})

it('bevarar äldre avtal orörda tills någon valt just det avtalet och jämfört båda filerna', async () => {
  const item = sample(2)
  expect(await evidence(item)).toEqual({ verified: null, stamped: null, source: item.source, path: null, size: null })
  await expect(query('update customer_contract_documents set archived_at = now() where id=$1', [item.documentId]))
    .rejects.toThrow('imported_pdf_verification_required')
  const { archiveImportedContractPdf } = await import('@/lib/customer-contracts/importedContractArchive')
  interrupt = item.path
  try {
    await expect(archiveImportedContractPdf(item)).rejects.toThrow('Avbruten hämtning')
  } finally {
    interrupt = ''
  }
  expect(files.get(archive + '/' + item.path)).toEqual(item.bytes)
  expect(await evidence(item)).toMatchObject({ verified: null, stamped: null, source: item.source })
  await expect(query('update customer_contract_documents set archived_at = now() where id=$1', [item.documentId]))
    .rejects.toThrow('imported_pdf_verification_required')
  await archiveImportedContractPdf(item)
  const verified = await evidence(item)
  expect(verified.verified).toBeTruthy()
  expect(verified).toMatchObject({ stamped: verified.verified, source: item.source, path: item.path, size: item.bytes.length })
  await archiveImportedContractPdf(item)
  expect(await evidence(item)).toEqual(verified)
  expect(uploads.filter(p => p === item.path)).toHaveLength(1)
  expect(files.get(original + '/' + item.source)).toEqual(item.bytes)
})

it('bevarar en avvikande kopia för utredning och avstår från att binda den', async () => {
  const item = sample(3), wrong = sample(4).bytes
  expect(wrong.length).toBe(item.bytes.length)
  await store(archive, item.path, wrong)
  const { archiveImportedContractPdf } = await import('@/lib/customer-contracts/importedContractArchive')
  await expect(archiveImportedContractPdf(item)).rejects.toThrow('imported_pdf_hash_mismatch')
  expect(uploads).not.toContain(item.path)
  expect(await evidence(item)).toMatchObject({ verified: null, stamped: null })
  expect(files.get(archive + '/' + item.path)).toEqual(wrong)
})

it('läser originalet på nytt och stoppar före uppladdning om kontrollsumman ändrats', async () => {
  const item = sample(4)
  files.set(original + '/' + item.source, sample(3).bytes)
  const { archiveImportedContractPdf } = await import('@/lib/customer-contracts/importedContractArchive')
  await expect(archiveImportedContractPdf(item)).rejects.toThrow('imported_pdf_hash_mismatch')
  expect(uploads).not.toContain(item.path)
  expect(await evidence(item)).toMatchObject({ verified: null, stamped: null })
})

it('kräver rätt kund, avtal och bolag, även när båda bolagen har egna undertecknade avtal', async () => {
  const item = sample(5)
  const { archiveImportedContractPdf } = await import('@/lib/customer-contracts/importedContractArchive')
  for (const mismatch of [{ customerId: a.customerId }, { contractId: b.contractId },
    { companyId: b.companyId, actorUserId: b.actorUserId }]) {
    await expect(archiveImportedContractPdf({ ...item, ...mismatch })).rejects.toMatchObject({ code: 'P0002' })
  }
  expect(await evidence(item)).toMatchObject({ verified: null, stamped: null })
  expect(await evidence(b)).toMatchObject({ verified: null, stamped: null })
  await archiveImportedContractPdf(item)
  expect((await evidence(item)).path).toBe(item.path)
})

it('binder ingen gammal observation om en fil bytt version mellan återläsning och registrering', async () => {
  const item = sample(8)
  const { archiveImportedContractPdf } = await import('@/lib/customer-contracts/importedContractArchive')
  replaceDuringRead = item.path
  try {
    await expect(archiveImportedContractPdf(item)).rejects.toMatchObject({ code: '40001', message: 'imported_pdf_object_changed' })
  } finally {
    replaceDuringRead = ''
  }
  expect(await evidence(item)).toMatchObject({ verified: null, stamped: null })
  await archiveImportedContractPdf(item)
  expect((await evidence(item)).verified).toBeTruthy()
  expect(uploads.filter(p => p === item.path)).toHaveLength(1)
})

it('18.12 bevarar redan verifierad historik men tillåter ingen ny arkivering i stängt bolag', async () => {
  const history = sample(11)
  const { archiveImportedContractPdf } = await import('@/lib/customer-contracts/importedContractArchive')
  await archiveImportedContractPdf(history)
  const before = await evidence(history)
  expect(before.verified).toBeTruthy()
  await seed(stack.db(), `update companies set lifecycle_status='closed',is_active=false where id='${b.companyId}'`)
  await expect(archiveImportedContractPdf(b)).rejects.toMatchObject({ code: '42501', message: 'imported_pdf_actor_required' })
  expect(uploads).not.toContain(b.path)
  expect(await evidence(history)).toEqual(before)
  expect(files.get(archive + '/' + history.path)).toEqual(history.bytes)
  expect(files.get(original + '/' + history.source)).toEqual(history.bytes)
})

it('behåller båda lagringsplatserna oförändrade utan gallringsbeslut', async () => {
  const item = sample(6)
  const { archiveImportedContractPdf } = await import('@/lib/customer-contracts/importedContractArchive')
  await archiveImportedContractPdf(item)
  await expect(query('update customer_authorization_documents set file_path = $2 where id=$1', [item.sourceId, a.source]))
    .rejects.toThrow('imported_pdf_source_already_bound')
  await expect(query('update customer_authorization_documents set file_size_bytes = 12 where id=$1', [item.sourceId]))
    .rejects.toThrow('imported_pdf_original_immutable')
  for (const [bucket, path] of [[original, item.source], [archive, item.path]]) {
    await expect(query('delete from storage.objects where bucket_id=$1 and name=$2', [bucket, path]))
      .rejects.toThrow('imported_pdf_purge_required')
    await expect(query("update storage.objects set name='utbytt.pdf' where bucket_id=$1 and name=$2", [bucket, path]))
      .rejects.toThrow('imported_pdf_storage_immutable')
  }
})

async function removalDecision(item: ReturnType<typeof sample>) {
  const { submitCustomerRecordRetention, reviewCustomerRecordRetention } = await import('@/lib/ediel/retention/customerRecordClasses')
  const companyId = item.companyId, retentionClass = 'contract_signed_pdf_bytes'
  const issuerId = uid(991), key = randomBytes(32)
  await seed(stack.db(), `update customers set status='archived' where id='${item.customerId}';
    insert into gridex_ediel_retention.issuers(id,company_id,legal_reference,legal_evidence,legal_hash,signing_key,valid_from,valid_to)
      values ('${issuerId}','${companyId}','syntetiskt','prov',encode(sha256('prov'::bytea),'hex'),
        decode('${key.toString('hex')}','hex'),now()-interval '1 day',now()+interval '1 day')`)
  const [{ basis }] = await query<{ basis: { targetHash: string } }>(
    'select gridex_ediel_retention.record_basis_v1($1,$2,$3) as basis', [companyId, retentionClass, item.documentId])
  const [{ actual }] = await query<{ actual: string }>(
    "select encode(sha256(convert_to(to_jsonb(d)::text,'UTF8')),'hex') actual from customer_contract_documents d where d.id=$1", [item.documentId])
  expect(basis.targetHash).toBe(actual)
  const document = Buffer.from('Syntetiskt gallringsbeslut')
  const instant = (hours: number) => new Date(Date.now() + hours * 3600000).toISOString()
  const payload = Buffer.from(JSON.stringify({
    format: 'ediel_customer_record_retention_policy_v1', retentionClass, sourceTable: 'customer_contract_documents',
    operation: 'remove_contract_pdf_bytes', companyId, customerId: item.customerId, targetId: item.documentId,
    targetHash: basis.targetHash, sourceHash: item.hash, documentHash: sha256(document), issuerLegalReference: 'syntetiskt',
    legalBasisReference: 'prov', journalPurposeReference: 'syntetiskt', accessRevocationRequired: true,
    issuedAt: instant(-2), retainUntil: instant(-1), expiresAt: instant(2), journalRetainUntil: instant(3),
  }))
  stack.signIn(item.actorUserId, companyId)
  const decision = await submitCustomerRecordRetention({ companyId, retentionClass, targetId: item.documentId, document,
    issuerReceipt: { issuerId, payloadBase64: payload.toString('base64'), signatureHex: createHmac('sha256', key).update(payload).digest('hex') },
  })
  expect(decision).toMatchObject({ status: 'submitted', issuerQualified: true })
  if (decision.status !== 'submitted') throw Error('Beslutet saknas')
  const input = { companyId, decisionId: decision.decisionId }
  stack.signIn(reviewer, companyId)
  expect(await reviewCustomerRecordRetention({ ...input, outcome: 'approve', reason: 'Verifierat prov' })).toMatchObject({ status: 'approved' })
  stack.signIn(item.actorUserId, companyId)
  return input
}

async function storageDelete(actor: string, bucket: string, path: string) {
  const result = await stack.db().transaction(async tx => {
    await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: 'authenticated', sub: actor })])
    await tx.exec("set local role authenticated; set local row_security=on; set local storage.operation='storage.object.delete_many'")
    return tx.query('delete from storage.objects where bucket_id=$1 and name=$2 returning id', [bucket, path])
  })
  if (result.rows.length !== 1) throw Error('Storage medgav inte raderingen')
  files.delete(bucket + '/' + path)
}

it('kräver aktuellt beslut för båda filerna och återupptar avbruten gallring utan förtida kvitto', async () => {
  const item = sample(7)
  const { archiveImportedContractPdf } = await import('@/lib/customer-contracts/importedContractArchive')
  const { purgeRetainedContractDocument } = await import('@/lib/ediel/retention/contractDocumentPurge')
  const { beginCustomerRecordRetention, requireContractRecordsAvailable } = await import('@/lib/ediel/retention/customerRecordClasses')
  await archiveImportedContractPdf(item)
  const input = await removalDecision(item)
  expect(await beginCustomerRecordRetention(input)).toMatchObject({
    status: 'storage_purge_pending', storagePath: item.path, originalStoragePath: item.source, replay: false,
  })
  await expect(requireContractRecordsAvailable(item)).rejects.toMatchObject({ message: 'customer_contract_records_retention_tombstoned' })
  await expect(archiveImportedContractPdf(item)).rejects.toMatchObject({ message: 'customer_contract_records_retention_tombstoned' })
  await stack.db().transaction(async tx => {
    await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: 'authenticated', sub: item.actorUserId })])
    await tx.exec("set local role authenticated; set local row_security=on; set local storage.operation='storage.object.get'")
    expect((await tx.query('select id from storage.objects where name in ($1,$2)', [item.source, item.path])).rows).toEqual([])
  })
  await expect(storageDelete(item.actorUserId, archive, item.path)).rejects.toThrow('imported_pdf_original_removal_required')

  const server = await import('@/lib/supabase/server')
  const client = await server.createSupabaseServerClient()
  const attempts: string[] = []
  vi.spyOn(client.storage, 'from').mockImplementation(bucket => ({
    remove: async ([path]: string[]) => {
      attempts.push(path)
      if (attempts.length === 2) throw Error('Avbruten gallring')
      await storageDelete(item.actorUserId, bucket, path)
      return { data: [{ name: path }], error: null }
    },
  }) as unknown as ReturnType<typeof client.storage.from>)
  vi.spyOn(server, 'createSupabaseServerClient').mockResolvedValue(client)
  await expect(purgeRetainedContractDocument(input)).rejects.toThrow('Avbruten gallring')
  expect(files.has(original + '/' + item.source)).toBe(false)
  expect(files.has(archive + '/' + item.path)).toBe(true)
  expect(await beginCustomerRecordRetention(input)).toMatchObject({ status: 'storage_purge_pending', replay: true })
  expect(await purgeRetainedContractDocument(input)).toMatchObject({
    status: 'storage_object_absent', physicalBytesObservedUnavailable: true, sourceHash: item.hash, byteLength: item.bytes.length,
  })
  expect(attempts).toEqual([item.source, item.path, item.path])
  expect(files.has(archive + '/' + item.path)).toBe(false)
  expect(await evidence(item)).toMatchObject({ source: null })
  expect(files.get(original + '/' + a.source)).toEqual(a.bytes)
  expect(files.get(archive + '/' + a.path)).toEqual(a.bytes)
})
