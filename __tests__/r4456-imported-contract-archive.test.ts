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
      ['contracts.create', 'contracts.read', 'customers.read', 'customers.write', 'documents.read'])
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
      if (files.has(bucket + '/' + path)) return { data: null, error: { statusCode: '409', message: 'Already exists' } }
      await store(bucket, path, bytes)
      return { data: { path }, error: null }
    },
    download: async (path: string) => {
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
