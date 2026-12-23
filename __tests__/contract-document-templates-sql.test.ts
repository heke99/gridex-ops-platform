// Avtalsmallar step A (quality/audits/samlad-atgardsplan-20261219/avtalsmallar-plan.md), owner decision 1 (2026-12-20).
// Runs the real forward migration 20261231730000 in PostgreSQL (PGlite), over table
// columns from supabase/schema.sql and the real gridex_can_read_company. Proves:
// only an active company owner (through service_role) saves and publishes; the
// server re-checks keys, required content and the validation hash computed in
// TypeScript; publish supersedes and is audited; a published version is
// immutable; RLS lets members read their own company's templates only (two
// companies). Not hosted RLS or production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { extractContractTemplateKeys } from '@/lib/contract-documents/format'
import type { ContractDocumentCustomerKind, ContractDocumentProductKey } from '@/lib/contract-documents/registry'
import { contractTemplateValidationSha256, sha256Hex, validateContractTemplate } from '@/lib/contract-documents/validate'
import { contractDocumentLegalSectionsFor } from '@/lib/contract-documents/registry'
import { STARTER_CONTRACT_TEMPLATE_KEYS } from '@/lib/contract-documents/starterTemplates'
import { COMPANY_A, COMPANY_B, starterSource } from './helpers/contractDocumentFixtures'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const migration = read('supabase/migrations/20261231730000_contract_document_templates.sql')
const legalContent = read('supabase/migrations/20261231910000_contract_document_template_legal_content.sql')
const tables = ['companies', 'company_memberships', 'audit_logs']

const uid = (n: number) => `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = COMPANY_A.id, B = COMPANY_B.id, PAUSED = '00000000-0000-4000-8000-00000000000c'
const OWNER_A = uid(1), ADMIN_A = uid(2), MEMBER_A = uid(3), DISABLED_OWNER_A = uid(4), REMOVED_OWNER_A = uid(5)
const SUSPENDED_OWNER_A = uid(6), OWNER_B = uid(7), MEMBER_B = uid(8), OWNER_PAUSED = uid(9), LEFT_A = uid(10)

let db: PGlite

async function q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows
}
async function one<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T> {
  const rows = await q<T>(sql, params)
  expect(rows).toHaveLength(1)
  return rows[0]
}
async function rpc(name: string, args: unknown[]): Promise<Row> {
  const placeholders = args.map((_, index) => `$${index + 1}`).join(', ')
  return (await one<{ result: Row }>(`select public.${name}(${placeholders}) as result`, args)).result
}
async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected the database call to fail')
}

type Draft = { source: string; product: ContractDocumentProductKey; kind: ContractDocumentCustomerKind }
const RORLIGT_PRIVATE: Draft = { source: starterSource('rorligt_manadspris', 'private'), product: 'rorligt_manadspris', kind: 'private' }
const KVARTSPRIS_BUSINESS: Draft = { source: starterSource('kvartspris', 'business'), product: 'kvartspris', kind: 'business' }

function saveDraft(draft: Draft, options: { company?: string; actor?: string; title?: string; expected?: string | null;
  fieldKeys?: string[]; checkboxKeys?: string[] } = {}) {
  const keys = extractContractTemplateKeys(draft.source)
  return rpc('gridex_contract_document_template_save_draft_v1', [options.company ?? A, options.actor ?? OWNER_A, draft.product,
    draft.kind, options.title ?? 'Avtalsmall', draft.source, options.fieldKeys ?? keys.fieldKeys,
    options.checkboxKeys ?? keys.checkboxKeys, options.expected ?? null])
}
function validationHash(draft: Draft): string {
  const result = validateContractTemplate({ sourceText: draft.source, productKey: draft.product, customerKind: draft.kind })
  expect(result.errors).toEqual([])
  return result.validationSha256!
}
/** The hash the TypeScript side would send if it skipped validation: lets the server-side checks be reached. */
function unvalidatedHash(draft: Draft): string {
  const keys = extractContractTemplateKeys(draft.source)
  return contractTemplateValidationSha256({ productKey: draft.product, customerKind: draft.kind, bodySha256: sha256Hex(draft.source),
    fieldKeys: keys.fieldKeys, checkboxKeys: keys.checkboxKeys })
}
const publish = (versionId: unknown, hash: string, options: { company?: string; actor?: string } = {}) =>
  rpc('gridex_contract_document_template_publish_v1', [options.company ?? A, options.actor ?? OWNER_A, versionId, hash])
const getPublished = (company: string, product: string, kind: string) =>
  rpc('gridex_contract_document_template_get_published_v1', [company, product, kind])
const audits = (action: string) => q(`select * from public.audit_logs where action = $1 order by created_at, id`, [action])

async function asUser<T>(userId: string | null, role: 'authenticated' | 'anon', work: () => Promise<T>): Promise<T> {
  await db.query(`select set_config('test.uid', $1, false)`, [userId ?? ''])
  await db.exec(`set role ${role}`)
  try {
    return await work()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('test.uid', '', false)`)
  }
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema auth;
    create role anon; create role authenticated; create role service_role;
    grant usage on schema auth to anon, authenticated, service_role;
    create function auth.role() returns text language sql stable as $$select current_setting('test.role', true)$$;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid', true), '')::uuid$$;
    create function public.gridex_is_current_session_allowed() returns boolean language sql stable as $$select auth.uid() is not null$$;
    create function public.gridex_user_is_platform_admin() returns boolean language sql stable as $$select false$$;`)
  for (const name of tables) {
    const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
    const columns = ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
      let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
      if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
      if (/DEFAULT public\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
      if (column.startsWith('id uuid')) column = 'id uuid primary key default gen_random_uuid()'
      return column
    })
    await db.exec(`create table public.${name} (${columns.join(', ')})`)
  }
  await db.exec(`alter table public.audit_logs alter column entity_type set not null, alter column entity_id set not null,
      alter column action set not null, alter column actor_type set not null, alter column request_id set not null,
      alter column correlation_id set not null, alter column resource_type set not null, alter column resource_id set not null;`)
  const canRead = schema.match(/CREATE FUNCTION public\.gridex_can_read_company\(p_company_id uuid\)[\s\S]*?\n\$\$;/)![0]
  await db.exec(canRead)
  await db.exec(migration)
  await db.exec(legalContent)

  await db.query(`insert into public.companies(id, name, status) values ($1, $2, 'active'), ($3, $4, 'onboarding'), ($5, 'Pausat Test AB', 'paused')`,
    [A, COMPANY_A.namn, B, COMPANY_B.namn, PAUSED])
  await db.query(`insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, disabled_at, removed_at, suspended_at)
    values ($1, $3, 'owner', 'active', true, null, null, null),
           ($1, $4, 'admin', 'active', true, null, null, null),
           ($1, $5, 'member', 'active', true, null, null, null),
           ($1, $6, 'owner', 'disabled', false, now(), null, null),
           ($1, $7, 'owner', 'active', true, null, now(), null),
           ($1, $8, 'owner', 'active', true, null, null, now()),
           ($1, $12, 'member', 'removed', false, null, now(), null),
           ($2, $9, 'owner', 'active', true, null, null, null),
           ($2, $10, 'viewer', 'active', true, null, null, null),
           ($11, $13, 'owner', 'active', true, null, null, null)`,
  [A, B, OWNER_A, ADMIN_A, MEMBER_A, DISABLED_OWNER_A, REMOVED_OWNER_A, SUSPENDED_OWNER_A, OWNER_B, MEMBER_B, PAUSED, LEFT_A, OWNER_PAUSED])
})
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`set session_replication_role = replica;
    delete from public.contract_document_template_versions; delete from public.contract_document_templates; delete from public.audit_logs;
    set session_replication_role = default;`)
  await db.query(`select set_config('test.role', 'service_role', false)`)
})

describe('server and TypeScript agree', () => {
  it('extracts the same keys and computes the same body and validation hashes for every starter template', async () => {
    for (const { productKey, customerKind } of STARTER_CONTRACT_TEMPLATE_KEYS) {
      const source = starterSource(productKey, customerKind)
      const keys = extractContractTemplateKeys(source)
      const row = await one<{ fields: string[]; checkboxes: string[]; body: string }>(
        `select public.gridex_contract_document_template_keys_v1($1, 'field') as fields,
                public.gridex_contract_document_template_keys_v1($1, 'checkbox') as checkboxes,
                encode(sha256(convert_to($1, 'UTF8')), 'hex') as body`, [source])
      expect(row.fields, `${productKey}.${customerKind}`).toEqual(keys.fieldKeys)
      expect(row.checkboxes, `${productKey}.${customerKind}`).toEqual(keys.checkboxKeys)
      expect(row.body).toBe(sha256Hex(source))
      const validation = await one<{ hash: string }>(`select public.gridex_contract_document_template_validation_sha256_v1($1, $2, $3, $4, $5) as hash`,
        [productKey, customerKind, row.body, row.fields, row.checkboxes])
      expect(validation.hash).toBe(validationHash({ source, product: productKey, kind: customerKind }))
    }
  })

  it('reads checkbox keys only at the start of a line and field keys anywhere', async () => {
    const source = 'Text {{kund.namn}} och [ ] villkor.accept: inte en kryssruta\r\n  [ ] fullmakt.byte: ja\n[ ] fullmakt.byte: igen\n{{bolag.namn}}{{kund.namn}}'
    const keys = extractContractTemplateKeys(source)
    expect(keys).toEqual({ fieldKeys: ['bolag.namn', 'kund.namn'], checkboxKeys: ['fullmakt.byte'] })
    const row = await one<{ fields: string[]; checkboxes: string[] }>(`select public.gridex_contract_document_template_keys_v1($1, 'field') as fields,
      public.gridex_contract_document_template_keys_v1($1, 'checkbox') as checkboxes`, [source])
    expect(row).toEqual({ fields: keys.fieldKeys, checkboxes: keys.checkboxKeys })
  })
})

describe('only the company owner saves and publishes (owner decision 1)', () => {
  it('lets the active owner save a draft and publish it, with audit rows', async () => {
    const saved = await saveDraft(RORLIGT_PRIVATE, { title: '  Rörligt \n månadspris\tprivat  ' })
    expect(saved).toMatchObject({ version_number: 1, status: 'draft', body_sha256: sha256Hex(RORLIGT_PRIVATE.source), unchanged: false })
    const template = await one(`select * from public.contract_document_templates where id = $1`, [saved.template_id])
    expect(template).toMatchObject({ company_id: A, product_key: 'rorligt_manadspris', customer_kind: 'private',
      title: 'Rörligt månadspris privat', created_by: OWNER_A })

    const published = await publish(saved.version_id, validationHash(RORLIGT_PRIVATE))
    expect(published).toMatchObject({ version_id: saved.version_id, status: 'published', already_published: false, superseded_version_id: null })
    const version = await one(`select * from public.contract_document_template_versions where id = $1`, [saved.version_id])
    expect(version).toMatchObject({ status: 'published', published_by: OWNER_A, validation_sha256: validationHash(RORLIGT_PRIVATE) })

    const [draftAudit] = await audits('contract_document_template.draft_saved')
    expect(draftAudit).toMatchObject({ company_id: A, actor_user_id: OWNER_A, actor_type: 'user', entity_id: saved.version_id,
      resource_type: 'contract_document_template_version', new_status: 'draft' })
    const [publishAudit] = await audits('contract_document_template.published')
    expect(publishAudit).toMatchObject({ company_id: A, actor_user_id: OWNER_A, previous_status: 'draft', new_status: 'published' })
    expect(publishAudit.metadata).toMatchObject({ product_key: 'rorligt_manadspris', customer_kind: 'private', version_number: 1,
      validation_sha256: validationHash(RORLIGT_PRIVATE) })
  })

  it('refuses admins, members, inactive owners and owners of another company', async () => {
    for (const actor of [ADMIN_A, MEMBER_A, DISABLED_OWNER_A, REMOVED_OWNER_A, SUSPENDED_OWNER_A, LEFT_A, OWNER_B]) {
      expect(await failure(saveDraft(RORLIGT_PRIVATE, { actor }))).toBe('contract_document_template_owner_required')
    }
    const saved = await saveDraft(RORLIGT_PRIVATE)
    for (const actor of [ADMIN_A, MEMBER_A, DISABLED_OWNER_A, OWNER_B]) {
      expect(await failure(publish(saved.version_id, validationHash(RORLIGT_PRIVATE), { actor }))).toBe('contract_document_template_owner_required')
    }
    // B's owner acting for B cannot reach A's version.
    expect(await failure(publish(saved.version_id, validationHash(RORLIGT_PRIVATE), { company: B, actor: OWNER_B })))
      .toBe('contract_document_template_version_not_found')
    expect(await one(`select status from public.contract_document_template_versions where id = $1`, [saved.version_id])).toEqual({ status: 'draft' })
    expect(await audits('contract_document_template.published')).toEqual([])
  })

  it('refuses a company that is not active or onboarding, and missing scope', async () => {
    expect(await failure(saveDraft(RORLIGT_PRIVATE, { company: PAUSED, actor: OWNER_PAUSED })))
      .toBe('contract_document_template_company_not_operational')
    expect(await failure(rpc('gridex_contract_document_template_save_draft_v1', [A, null, 'kvartspris', 'private', 'T', 'x', [], [], null])))
      .toBe('contract_document_template_scope_required')
    const onboarding = await saveDraft(KVARTSPRIS_BUSINESS, { company: B, actor: OWNER_B })
    expect(onboarding.status).toBe('draft')
  })

  it('is callable only by service_role', async () => {
    await db.query(`select set_config('test.role', 'authenticated', false)`)
    expect(await failure(saveDraft(RORLIGT_PRIVATE))).toBe('contract_document_template_service_role_required')
    expect(await failure(getPublished(A, 'rorligt_manadspris', 'private'))).toBe('contract_document_template_service_role_required')
    await db.query(`select set_config('test.role', 'service_role', false)`)
    for (const role of ['authenticated', 'anon'] as const) {
      const message = await asUser(OWNER_A, role, () => failure(saveDraft(RORLIGT_PRIVATE)))
      expect(message).toMatch(/permission denied for function/)
      const getMessage = await asUser(OWNER_A, role, () => failure(getPublished(A, 'rorligt_manadspris', 'private')))
      expect(getMessage).toMatch(/permission denied for function/)
    }
  })
})

describe('save_draft', () => {
  it('validates product, kind, title, text and keys', async () => {
    const keys = extractContractTemplateKeys(RORLIGT_PRIVATE.source)
    const call = (product: string, kind: string, title: string, source: string, fields = keys.fieldKeys, boxes = keys.checkboxKeys) =>
      failure(rpc('gridex_contract_document_template_save_draft_v1', [A, OWNER_A, product, kind, title, source, fields, boxes, null]))
    expect(await call('elpris', 'private', 'T', RORLIGT_PRIVATE.source)).toBe('contract_document_template_product_invalid')
    expect(await call('kvartspris', 'consumer', 'T', RORLIGT_PRIVATE.source)).toBe('contract_document_template_kind_invalid')
    expect(await call('kvartspris', 'private', '   ', RORLIGT_PRIVATE.source)).toBe('contract_document_template_title_invalid')
    expect(await call('kvartspris', 'private', '\n\t ', RORLIGT_PRIVATE.source)).toBe('contract_document_template_title_invalid')
    expect(await call('kvartspris', 'private', 'T', ' \n ', [], [])).toBe('contract_document_template_source_empty')
    expect(await call('kvartspris', 'private', 'T', 'x'.repeat(200001), [], [])).toBe('contract_document_template_source_too_large')
    expect(await call('rorligt_manadspris', 'private', 'T', RORLIGT_PRIVATE.source, keys.fieldKeys.slice(1)))
      .toBe('contract_document_template_keys_mismatch')
    expect(await call('rorligt_manadspris', 'private', 'T', RORLIGT_PRIVATE.source, keys.fieldKeys, [...keys.checkboxKeys, 'anger.extra']))
      .toBe('contract_document_template_keys_mismatch')
    expect(await q(`select * from public.contract_document_templates`)).toEqual([])
  })

  it('edits the one draft, reports an unchanged save, and refuses a stale draft id', async () => {
    const first = await saveDraft(RORLIGT_PRIVATE)
    const edited = { ...RORLIGT_PRIVATE, source: `${RORLIGT_PRIVATE.source}\nEn extra rad.` }
    const second = await saveDraft(edited, { expected: first.version_id as string })
    expect(second).toMatchObject({ version_id: first.version_id, version_number: 1, unchanged: false, body_sha256: sha256Hex(edited.source) })
    const again = await saveDraft(edited, { expected: first.version_id as string })
    expect(again).toMatchObject({ version_id: first.version_id, unchanged: true })
    expect(await audits('contract_document_template.draft_saved')).toHaveLength(2)

    expect(await failure(saveDraft(edited, { expected: '99999999-9999-4999-8999-999999999999' })))
      .toBe('contract_document_template_draft_conflict')
    await publish(first.version_id, validationHash(edited))
    // The draft the editor was showing is now published: a save based on it is stale.
    expect(await failure(saveDraft(RORLIGT_PRIVATE, { expected: first.version_id as string }))).toBe('contract_document_template_draft_conflict')
  })

  it('keeps one template per company, product and kind, separately for each company', async () => {
    const a = await saveDraft(KVARTSPRIS_BUSINESS)
    const b = await saveDraft(KVARTSPRIS_BUSINESS, { company: B, actor: OWNER_B })
    expect(a.template_id).not.toBe(b.template_id)
    const rows = await q(`select company_id, product_key, customer_kind from public.contract_document_templates order by company_id`)
    expect(rows).toEqual([
      { company_id: A, product_key: 'kvartspris', customer_kind: 'business' },
      { company_id: B, product_key: 'kvartspris', customer_kind: 'business' },
    ])
  })
})

describe('publish', () => {
  it('supersedes the previous published version and audits both changes', async () => {
    const v1 = await saveDraft(RORLIGT_PRIVATE)
    await publish(v1.version_id, validationHash(RORLIGT_PRIVATE))
    const next = { ...RORLIGT_PRIVATE, source: `${RORLIGT_PRIVATE.source}\nVersion två.` }
    const v2 = await saveDraft(next)
    expect(v2).toMatchObject({ version_number: 2, template_id: v1.template_id })
    const published = await publish(v2.version_id, validationHash(next))
    expect(published).toMatchObject({ version_id: v2.version_id, superseded_version_id: v1.version_id, already_published: false })

    const versions = await q(`select id, version_number, status, superseded_by_version_id from public.contract_document_template_versions
      order by version_number`)
    expect(versions).toEqual([
      { id: v1.version_id, version_number: 1, status: 'superseded', superseded_by_version_id: v2.version_id },
      { id: v2.version_id, version_number: 2, status: 'published', superseded_by_version_id: null },
    ])
    const [superseded] = await audits('contract_document_template.superseded')
    expect(superseded).toMatchObject({ company_id: A, actor_user_id: OWNER_A, entity_id: v1.version_id,
      previous_status: 'published', new_status: 'superseded' })
    expect(superseded.metadata).toMatchObject({ superseded_by_version_id: v2.version_id })
    expect(await audits('contract_document_template.published')).toHaveLength(2)

    const current = await getPublished(A, 'rorligt_manadspris', 'private')
    expect(current).toMatchObject({ version_id: v2.version_id, version_number: 2, source_text: next.source, company_id: A,
      validation_sha256: validationHash(next) })
  })

  it('is idempotent for the same version and hash, and refuses publishing a superseded version', async () => {
    const v1 = await saveDraft(RORLIGT_PRIVATE)
    const hash = validationHash(RORLIGT_PRIVATE)
    await publish(v1.version_id, hash)
    expect(await publish(v1.version_id, hash)).toMatchObject({ version_id: v1.version_id, already_published: true })
    expect(await audits('contract_document_template.published')).toHaveLength(1)
    expect(await failure(publish(v1.version_id, '0'.repeat(64)))).toBe('contract_document_template_not_draft')
    const next = { ...RORLIGT_PRIVATE, source: `${RORLIGT_PRIVATE.source}\nNy.` }
    const v2 = await saveDraft(next)
    await publish(v2.version_id, validationHash(next))
    expect(await failure(publish(v1.version_id, hash))).toBe('contract_document_template_not_draft')
  })

  it('refuses a hash that does not match the stored version', async () => {
    const saved = await saveDraft(RORLIGT_PRIVATE)
    expect(await failure(publish(saved.version_id, 'not-a-hash'))).toBe('contract_document_template_publish_input_invalid')
    const otherKind = unvalidatedHash({ ...RORLIGT_PRIVATE, kind: 'business' })
    expect(await failure(publish(saved.version_id, otherKind))).toBe('contract_document_template_validation_mismatch')
    const otherText = validationHash(KVARTSPRIS_BUSINESS)
    expect(await failure(publish(saved.version_id, otherText))).toBe('contract_document_template_validation_mismatch')
  })

  it('refuses a template without the company phone, website or a section the law requires (20261231910000)', async () => {
    const lines = (draft: Draft, keep: (line: string) => boolean): Draft => ({ ...draft, source: draft.source.split('\n').filter(keep).join('\n') })
    const refused = async (draft: Draft, label: string) => {
      const saved = await saveDraft(draft)
      expect(await failure(publish(saved.version_id, unvalidatedHash(draft))), label).toBe('contract_document_template_required_content_missing')
    }
    for (const draft of [RORLIGT_PRIVATE, KVARTSPRIS_BUSINESS]) {
      for (const key of ['bolag.telefon', 'bolag.webb']) await refused(lines(draft, (line) => !line.includes(`{{${key}}}`)), key)
      for (const section of contractDocumentLegalSectionsFor(draft.product).filter(({ when }) => when !== 'tidsbestamt')) {
        await refused(lines(draft, (line) => line.trim() !== `[[avsnitt:${section.key}]]`), section.key)
      }
    }
    // A marker inside a line is text, not a marker.
    await refused({ ...RORLIGT_PRIVATE, source: RORLIGT_PRIVATE.source.replace('[[avsnitt:klagomal]]', 'Text [[avsnitt:klagomal]]') }, 'inline')
    expect(await audits('contract_document_template.published')).toEqual([])
  })

  it('publishes every starter template of the first migration, and keeps the publish function for service_role only', async () => {
    for (const { productKey, customerKind } of STARTER_CONTRACT_TEMPLATE_KEYS.filter((key) => key.productKey !== 'portfoljpris')) {
      const draft: Draft = { source: starterSource(productKey, customerKind), product: productKey, kind: customerKind }
      const saved = await saveDraft(draft)
      expect(await publish(saved.version_id, validationHash(draft)), `${productKey}.${customerKind}`).toMatchObject({ status: 'published' })
    }
    for (const role of ['authenticated', 'anon'] as const) {
      expect(await asUser(OWNER_A, role, () => failure(publish(A, '0'.repeat(64))))).toMatch(/permission denied for function/)
    }
  })

  it('re-checks required content the TypeScript validation demands', async () => {
    const without = (draft: Draft, pattern: RegExp): Draft => {
      const source = draft.source.split('\n').filter((line) => !pattern.test(line)).join('\n')
      expect(source).not.toBe(draft.source)
      return { ...draft, source }
    }
    const cases: Draft[] = [
      without(RORLIGT_PRIVATE, /^\[ \] villkor\.accept:/),
      without(RORLIGT_PRIVATE, /^\[\[underskrift:kund\]\]$/),
      without(RORLIGT_PRIVATE, /^\[ \] anger\.tidig_start:/),
      // Owner decision 3: a business template needs the sole-trader withdrawal section too.
      { ...KVARTSPRIS_BUSINESS, source: KVARTSPRIS_BUSINESS.source.replace(/^\{\{#om angerratt\}\}$/gm, '{{#om enskild_firma}}') },
      without(KVARTSPRIS_BUSINESS, /^\[ \] samtycke\.kvartspris:/),
      without(KVARTSPRIS_BUSINESS, /^\[ \] fullmakt\.byte:/),
      { ...RORLIGT_PRIVATE, product: 'timpris' },
    ]
    for (const draft of cases) {
      expect(validateContractTemplate({ sourceText: draft.source, productKey: draft.product, customerKind: draft.kind }).ok).toBe(false)
      const saved = await saveDraft(draft)
      expect(await failure(publish(saved.version_id, unvalidatedHash(draft)))).toBe('contract_document_template_required_content_missing')
    }
    expect(await audits('contract_document_template.published')).toEqual([])
  })
})

describe('published versions are immutable', () => {
  it('refuses direct edits, deletes and status changes outside the publish function', async () => {
    const saved = await saveDraft(RORLIGT_PRIVATE)
    const draftOnly = await saveDraft(KVARTSPRIS_BUSINESS)
    await publish(saved.version_id, validationHash(RORLIGT_PRIVATE))
    const id = saved.version_id
    expect(await failure(q(`update public.contract_document_template_versions set source_text = 'x' where id = $1`, [id])))
      .toBe('contract_document_template_version_immutable')
    expect(await failure(q(`update public.contract_document_template_versions set status = 'superseded', superseded_at = now(),
      superseded_by_version_id = $2 where id = $1`, [id, draftOnly.version_id]))).toBe('contract_document_template_version_immutable')
    expect(await failure(q(`update public.contract_document_template_versions set status = 'draft', published_at = null,
      published_by = null, validation_sha256 = null where id = $1`, [id]))).toBe('contract_document_template_version_immutable')
    expect(await failure(q(`delete from public.contract_document_template_versions where id = $1`, [id])))
      .toBe('contract_document_template_version_immutable')
    expect(await failure(q(`update public.contract_document_template_versions set status = 'published', published_at = now(),
      published_by = $2, validation_sha256 = $3 where id = $1`, [draftOnly.version_id, OWNER_A, '0'.repeat(64)])))
      .toBe('contract_document_template_publish_requires_rpc')
    expect(await failure(q(`insert into public.contract_document_template_versions(template_id, company_id, version_number, source_text,
      body_sha256, status, validation_sha256, created_by, published_by, published_at)
      values ($1, $2, 9, 'x', $3, 'published', $3, $4, $4, now())`, [saved.template_id, A, '0'.repeat(64), OWNER_A])))
      .toBe('contract_document_template_version_must_start_as_draft')
    expect(await failure(q(`update public.contract_document_template_versions set company_id = $2 where id = $1`, [draftOnly.version_id, B])))
      .toBe('contract_document_template_version_identity_immutable')
    expect(await failure(q(`update public.contract_document_templates set company_id = $2 where id = $1`, [saved.template_id, B])))
      .toBe('contract_document_template_identity_immutable')
    // A draft may still be discarded.
    await q(`delete from public.contract_document_template_versions where id = $1`, [draftOnly.version_id])
    expect(await one(`select status, source_text from public.contract_document_template_versions where id = $1`, [id]))
      .toEqual({ status: 'published', source_text: RORLIGT_PRIVATE.source })
  })

  it('gives authenticated and service_role no direct write rights', async () => {
    const saved = await saveDraft(RORLIGT_PRIVATE)
    for (const role of ['authenticated', 'service_role']) {
      await db.query(`select set_config('test.uid', $1, false)`, [OWNER_A])
      await db.exec(`set role ${role}`)
      try {
        expect(await failure(q(`insert into public.contract_document_templates(company_id, product_key, customer_kind, title, created_by)
          values ($1, 'timpris', 'private', 'T', $2)`, [A, OWNER_A]))).toMatch(/permission denied for table/)
        expect(await failure(q(`update public.contract_document_template_versions set source_text = 'x' where id = $1`, [saved.version_id])))
          .toMatch(/permission denied for table/)
        expect(await failure(q(`delete from public.contract_document_templates`))).toMatch(/permission denied for table/)
      } finally {
        await db.exec('reset role')
      }
    }
  })
})

describe('RLS: company members read their own company only', () => {
  it('shows A to its members and B to its members, nothing to others', async () => {
    const a = await saveDraft(RORLIGT_PRIVATE)
    await publish(a.version_id, validationHash(RORLIGT_PRIVATE))
    const b = await saveDraft(KVARTSPRIS_BUSINESS, { company: B, actor: OWNER_B })
    const visible = (user: string | null) => asUser(user, 'authenticated', async () => ({
      templates: (await q<{ company_id: string }>(`select company_id from public.contract_document_templates order by company_id`)).map((r) => r.company_id),
      versions: (await q<{ id: string }>(`select id from public.contract_document_template_versions order by id`)).map((r) => r.id),
    }))
    for (const user of [OWNER_A, ADMIN_A, MEMBER_A]) {
      expect(await visible(user)).toEqual({ templates: [A], versions: [a.version_id] })
    }
    for (const user of [OWNER_B, MEMBER_B]) {
      expect(await visible(user)).toEqual({ templates: [B], versions: [b.version_id] })
    }
    for (const user of [LEFT_A, DISABLED_OWNER_A, null]) {
      expect(await visible(user)).toEqual({ templates: [], versions: [] })
    }
    expect(await asUser(OWNER_A, 'anon', () => failure(q(`select * from public.contract_document_templates`))))
      .toMatch(/permission denied for table/)
  })

  it('get_published returns only the asked company template', async () => {
    const a = await saveDraft(RORLIGT_PRIVATE)
    await publish(a.version_id, validationHash(RORLIGT_PRIVATE))
    expect(await getPublished(B, 'rorligt_manadspris', 'private')).toBeNull()
    expect(await getPublished(A, 'rorligt_manadspris', 'business')).toBeNull()
    expect(await getPublished(A, 'rorligt_manadspris', 'private')).toMatchObject({ company_id: A, version_id: a.version_id })
    const b = await saveDraft(RORLIGT_PRIVATE, { company: B, actor: OWNER_B })
    expect(await getPublished(B, 'rorligt_manadspris', 'private')).toBeNull()
    await publish(b.version_id, validationHash(RORLIGT_PRIVATE), { company: B, actor: OWNER_B })
    expect(await getPublished(B, 'rorligt_manadspris', 'private')).toMatchObject({ company_id: B, version_id: b.version_id })
    expect(await getPublished(A, 'rorligt_manadspris', 'private')).toMatchObject({ company_id: A, version_id: a.version_id })
  })
})
