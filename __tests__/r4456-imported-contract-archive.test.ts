// 24.2b, befintliga inskannade original i två provbolag. Endast Storage är simulerat.
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'
import { seed, uid } from './helpers/newBusinessGateDatabase'
import { loadRetentionCatalogs, sha256 } from './helpers/registeredSupplyBasisFixture'
import { minimalPdf } from './helpers/minimalPdf'
import { applyForwardMigration } from './helpers/forwardMigration'

vi.mock('server-only', () => ({}))
const stack = createNativeRestStack()
const original = 'customer-documents'
const archive = 'customer-contract-documents'
const files = new Map<string, Buffer>()
const uploads: string[] = []
let interrupt = ''
function sample(n: number) {
  const companyId = uid(n < 10 ? 1 : 2), actorUserId = uid(n < 10 ? 11 : 12)
  const customerId = uid(n + 50), contractId = uid(n + 100), documentId = uid(n + 150), sourceId = uid(n + 200)
  const bytes = minimalPdf('Provavtal ' + n)
  const hash = sha256(bytes)
  const source = customerId + '/customer/complete_agreement/avtal.pdf'
  const path = companyId + '/' + contractId + '/signed-contract-' + hash + '.pdf'
  return { companyId, actorUserId, customerId, contractId, documentId, sourceId, source, path, hash, bytes }
}
const a = sample(1), b = sample(10)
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
      ['contracts.create', 'contracts.write', 'contracts.read', 'customers.read', 'customers.write', 'documents.read'])
    await seed(db, `
      update companies set lifecycle_status='active', is_active=true;
      insert into storage.buckets(id,name,public) values ('customer-documents','customer-documents',false),
        ('customer-contract-documents','customer-contract-documents',false);
      insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where t.tgname='e035_process_after_write' on conflict do nothing;`)
    for (const t of [a, b, sample(2), sample(3), sample(4), sample(5), sample(6), sample(7)]) {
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
    await applyForwardMigration(db, '20270120633001_imported_contract_pdf_archive')
  })
  const { supabaseService } = await import('@/lib/supabase/service')
  vi.spyOn(supabaseService.storage, 'from').mockImplementation(bucket => ({
    upload: async (path: string, bytes: Buffer, options: { upsert: boolean }) => {
      expect(options.upsert).toBe(false)
      uploads.push(path)
      if (files.has(bucket + '/' + path)) return { data: null, error: { statusCode: '409', message: 'Already exists' } }
      await store(bucket, path, bytes)
      return { data: { path }, error: null }
    },
    download: async (path: string) => {
      if (interrupt === path) throw Error('Avbruten hämtning')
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
  verified: Date | null; stamped: Date | null; source: string; path: string | null; size: number | null
}>(`select p.verified_at as verified,d.archived_at as stamped,d.storage_path as source,
         p.archive_path as path,p.byte_length::int as size
    from customer_contract_documents d left join gridex_contract_archive.imported_pdf_proofs p on p.document_id = d.id
    where d.id = $1`, [item.documentId]))[0]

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

it('18.12 bevarar redan verifierad historik men tillåter ingen ny arkivering i stängt bolag', async () => {
  const before = await evidence(a)
  await seed(stack.db(), `update companies set lifecycle_status='closed',is_active=false where id='${b.companyId}'`)
  const { archiveImportedContractPdf } = await import('@/lib/customer-contracts/importedContractArchive')
  await expect(archiveImportedContractPdf(b)).rejects.toMatchObject({ code: '42501', message: 'imported_pdf_actor_required' })
  expect(uploads).not.toContain(b.path)
  expect(await evidence(a)).toEqual(before)
})
