// r443: prod-objekt
// Main 72 (Ediel): kolumner, nycklar och constraints som koden på main använder och som
// prod har. Hela GEN-exporten (supabase/schema.sql) laddas i PGlite, framåtmigreringen
// 20261222500000 körs, och den verkliga koden anropas genom supabase-js mot riktig SQL.
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteRestFetch, type RestLogEntry } from './helpers/r443PgliteRest'
import { permissionAckMessage } from './fixtures/prodat-permission-ack'

const holder = vi.hoisted(() => ({ db: null as PGlite | null, log: [] as RestLogEntry[], client: null as unknown }))
vi.mock('@/lib/supabase/service', () => ({
  get supabaseService() { return holder.client },
  SUPABASE_SERVICE_URL: 'http://pglite.local',
}))

const { resolveAndStoreProdatAperakErrors, attachAperakErrorDetailsToMessage } = await import('@/lib/ediel/testing/aperakErrorRuleRegistry')
const { upsertEdielTgtDynamicTestData, getEdielTgtDynamicTestDataForCase } = await import('@/lib/ediel/testing/tgtTestDataStore')
const { safeUpsert } = await import('@/app/admin/ediel/system-tests/actions.part-1')
const { requestedEdielCapability } = await import('@/lib/ediel/core/futureCapabilityPolicy')

const MIGRATION = fs.readFileSync('supabase/migrations/20261222500000_prodobj_ediel_aperak_ack_tgt_contract.sql', 'utf8')
const COMPANY_A = '0a000000-0000-4000-8000-00000000000a'
const COMPANY_B = '0b000000-0000-4000-8000-00000000000b'
const MESSAGE_A = '1a000000-0000-4000-8000-00000000000a'
const MESSAGE_B = '1b000000-0000-4000-8000-00000000000b'
const APERAK_A = '2a000000-0000-4000-8000-00000000000a'

let db: PGlite
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows

async function seedMessage(id: string, companyId: string, row: Record<string, unknown>) {
  const columns = new Set((await q<{ attname: string }>(`select attname from pg_attribute where attrelid = 'public.ediel_messages'::regclass and attnum > 0 and not attisdropped and attgenerated = ''`)).map((r) => r.attname))
  const payload = Object.fromEntries(Object.entries({ ...row, id, company_id: companyId }).filter(([key]) => columns.has(key)))
  const keys = Object.keys(payload).map((key) => `"${key}"`).join(', ')
  await db.query(`insert into public.ediel_messages (${keys}) select ${keys} from jsonb_populate_record(null::public.ediel_messages, $1::jsonb)`, [JSON.stringify(payload)])
}

function useClient() {
  holder.client = createClient('http://pglite.local', 'service-role-test', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: pgliteRestFetch(() => db, holder.log) },
  })
}

const message = (id: string, companyId: string) => ({ ...permissionAckMessage('Z15', 'S17', 'A75', 'X99'), id, company_id: companyId })

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(MIGRATION)
  await db.exec('set session_replication_role = replica')
  await db.exec(`insert into gridex_correction_process.epochs(table_name) values ('metering_points') on conflict do nothing`)
  await db.query(`insert into public.companies(id, name, status) values ($1, 'Synthetic A', 'active'), ($2, 'Synthetic B', 'active')`, [COMPANY_A, COMPANY_B])
  await seedMessage(MESSAGE_A, COMPANY_A, message(MESSAGE_A, COMPANY_A))
  await seedMessage(MESSAGE_B, COMPANY_B, message(MESSAGE_B, COMPANY_B))
  await seedMessage(APERAK_A, COMPANY_A, { ...message(APERAK_A, COMPANY_A), direction: 'outbound', message_family: 'APERAK', message_code: 'APERAK' })
  await db.exec('set session_replication_role = origin')
  useClient()
}, 600_000)

afterAll(async () => { await db?.close() })

describe('r443 prod-objekt Ediel: migreringen', () => {
  it('är idempotent och en no-op när prods definitioner redan finns', async () => {
    const before = await q(`select count(*)::int as n from pg_attribute where attrelid = 'public.ediel_aperak_error_details'::regclass and attnum > 0 and not attisdropped`)
    await db.exec(MIGRATION)
    const after = await q(`select count(*)::int as n from pg_attribute where attrelid = 'public.ediel_aperak_error_details'::regclass and attnum > 0 and not attisdropped`)
    expect(after).toEqual(before)
  })

  it('stoppar när ett objekt finns men avviker från prod', async () => {
    await db.exec('begin')
    try {
      await db.exec(`alter table public.ediel_mailboxes alter column last_poll_status type varchar(20)`)
      await expect(db.exec(MIGRATION)).rejects.toThrow(/r443_prodobj_ediel_unexpected_definition[\s\S]*last_poll_status/)
    } finally { await db.exec('rollback') }
  })

  it('stoppar en NOT NULL-kolumn utan default när tabellen har rader', async () => {
    await db.exec('begin')
    try {
      await db.exec(`alter table public.ediel_tgt_test_data drop column raw_text`)
      await db.exec(`set session_replication_role = replica; insert into public.ediel_tgt_test_data(test_suite, role_code, test_case_code, data_key) values ('s', 'r', 'c', 'k'); set session_replication_role = origin`)
      await expect(db.exec(MIGRATION)).rejects.toThrow(/not_null_without_default_on_rows: ediel_tgt_test_data\.raw_text/)
    } finally { await db.exec('rollback') }
  })
})

describe('r443 prod-objekt Ediel: APERAK-registret', () => {
  it('lagrar valideringsfel och APERAK-detaljer via upsert på de unika upsert_v1b-nycklarna, idempotent', async () => {
    const first = await resolveAndStoreProdatAperakErrors({ message: message(MESSAGE_A, COMPANY_A) as never })
    expect(first.errors).toMatchObject([{ fieldCode: '324', ercCode: '42' }])
    const issues = await q<{ n: number }>(`select count(*)::int as n from public.ediel_message_validation_issues where message_id = $1`, [MESSAGE_A])
    const details = await q<{ n: number }>(`select count(*)::int as n from public.ediel_aperak_error_details where source_message_id = $1`, [MESSAGE_A])
    expect(issues[0].n).toBeGreaterThan(0)
    expect(details[0].n).toBe(issues[0].n)
    expect(holder.log.filter((entry) => entry.error)).toEqual([])

    await resolveAndStoreProdatAperakErrors({ message: message(MESSAGE_A, COMPANY_A) as never })
    expect((await q<{ n: number }>(`select count(*)::int as n from public.ediel_message_validation_issues where message_id = $1`, [MESSAGE_A]))[0].n).toBe(issues[0].n)
    expect((await q<{ n: number }>(`select count(*)::int as n from public.ediel_aperak_error_details where source_message_id = $1`, [MESSAGE_A]))[0].n).toBe(details[0].n)
    const linked = await q<{ ok: boolean }>(`select bool_and(d.validation_issue_id = i.id and i.message_id = d.source_message_id) as ok
      from public.ediel_aperak_error_details d join public.ediel_message_validation_issues i on i.id = d.validation_issue_id where d.source_message_id = $1`, [MESSAGE_A])
    expect(linked[0].ok).toBe(true)
  })

  it('håller två bolags meddelanden åtskilda och kopplar APERAK bara till rätt källa', async () => {
    await resolveAndStoreProdatAperakErrors({ message: message(MESSAGE_B, COMPANY_B) as never })
    await attachAperakErrorDetailsToMessage({ sourceMessageId: MESSAGE_A, aperakMessageId: APERAK_A })
    const rows = await q<{ company_id: string; attached: number; total: number }>(`select m.company_id, count(d.aperak_message_id)::int as attached, count(*)::int as total
      from public.ediel_aperak_error_details d join public.ediel_messages m on m.id = d.source_message_id group by m.company_id order by m.company_id`)
    expect(rows).toEqual([
      { company_id: COMPANY_A, attached: rows[0].total, total: rows[0].total },
      { company_id: COMPANY_B, attached: 0, total: rows[1].total },
    ])
    expect(rows[1].total).toBeGreaterThan(0)
  })

  it('felväg: okänt källmeddelande avvisas av prods FK', async () => {
    await expect(db.query(`insert into public.ediel_aperak_error_details(source_message_id, application_error, free_text_code, free_text) values (gen_random_uuid(), '42', '324', 'x')`))
      .rejects.toThrow(/ediel_aperak_error_details_source_message_id_fkey/)
  })

  it('regelregistrets kolumner och CHECK följer prod', async () => {
    await expect(db.query(`insert into public.ediel_aperak_error_rules(message_family, message_code, error_key, rule_key, application_error, free_text_code, free_text, direction)
      values ('PRODAT', 'Z15', 'k', 'r', '42', '324', 'x', 'sideways')`)).rejects.toThrow(/ediel_aperak_error_rules_direction_chk/)
    const [row] = await q(`insert into public.ediel_aperak_error_rules(message_family, message_code, error_key, rule_key, application_error, free_text_code, free_text, rule_description, applies_to_field, source_document, source_reference)
      values ('PRODAT', 'Z15', 'k', 'r', '42', '324', 'x', 'beskrivning', '324', 'dok', 'ref') returning priority, environment, direction, rule_description, applies_to_field, source_document, source_reference`)
    expect(row).toEqual({ priority: 100, environment: 'all', direction: 'inbound', rule_description: 'beskrivning', applies_to_field: '324', source_document: 'dok', source_reference: 'ref' })
  })
})

describe('r443 prod-objekt Ediel: TGT-testdata, ACK-regler och mätpunkter', () => {
  it('TGT-testdata upsertas på (test_suite, role_code, test_case_code) med prods data_key-default', async () => {
    const raw = '209 Anläggningsid 735999999999999999'
    const first = await upsertEdielTgtDynamicTestData({ suite: 'PRODAT' as never, roleCode: 'ELHANDLARE' as never, testCaseCode: 'TC-1', title: 'Första', rawText: raw })
    const second = await upsertEdielTgtDynamicTestData({ suite: 'PRODAT' as never, roleCode: 'ELHANDLARE' as never, testCaseCode: 'TC-1', title: 'Andra', rawText: raw })
    expect(second.id).toBe(first.id)
    const rows = await q(`select title, data_key, raw_text from public.ediel_tgt_test_data where test_case_code = 'TC-1'`)
    expect(rows).toEqual([{ title: 'Andra', data_key: 'portal_payload', raw_text: raw }])
    expect(await getEdielTgtDynamicTestDataForCase('PRODAT' as never, 'ELHANDLARE' as never, 'TC-1')).toBeTruthy()
  })

  it('ACK-regler upsertas på rule_key med prods defaults för negativ APERAK och UTILTS-ERR', async () => {
    const base = { message_family: 'PRODAT', message_code: 'Z15', inbound_family: 'PRODAT', syntax_response: 'CONTRL', application_response: 'APERAK', deadline_minutes: 30 }
    await safeUpsert('ediel_ack_rules', { ...base, rule_key: 'PRODAT:Z15:ACK', requires_utilts_err: true }, 'rule_key')
    await safeUpsert('ediel_ack_rules', { ...base, rule_key: 'PRODAT:Z15:ACK', requires_utilts_err: false }, 'rule_key')
    expect(await q(`select requires_utilts_err, negative_aperak_on_error from public.ediel_ack_rules where rule_key = 'PRODAT:Z15:ACK'`))
      .toEqual([{ requires_utilts_err: false, negative_aperak_on_error: true }])
  })

  it('mätpunktens metering_type och installation_date sparas skilt från start_date via gridex_insert_jsonb_row', async () => {
    await db.exec('set session_replication_role = replica')
    try {
      const [{ row }] = await q<{ row: Record<string, unknown> }>(`select public.gridex_insert_jsonb_row('public.metering_points'::regclass, $1::jsonb) as row`, [JSON.stringify({
        // site_id är NOT NULL i produktionen; FK-kontrollen är avstängd i replikaläget.
        company_id: COMPANY_A, site_id: '00000000-0000-4000-8000-000000000991', metering_point_id: '735999999999999991', status: 'active', metering_type: 'production', start_date: '2027-01-01', installation_date: '2026-11-15',
      })])
      expect(row).toMatchObject({ metering_type: 'production', start_date: '2027-01-01', installation_date: '2026-11-15' })
      await expect(db.query(`update public.metering_points set metering_type = 'bogus' where metering_point_id = '735999999999999991'`)).rejects.toThrow(/metering_points_metering_type_check/)
    } finally { await db.exec('set session_replication_role = origin') }
  })

  it('pollstatus och meddelandets intent läses som hela rader', async () => {
    await db.exec('set session_replication_role = replica')
    await db.query(`update public.ediel_messages set message_intent = 'energy_sharing', parsed_payload = '{}'::jsonb where id = $1`, [MESSAGE_A])
    await db.query(`update public.ediel_messages set message_intent = null, parsed_payload = '{"requestedCapability":"energy_sharing"}'::jsonb where id = $1`, [MESSAGE_B])
    await db.exec('set session_replication_role = origin')
    const client = holder.client as ReturnType<typeof createClient>
    const { data, error } = await client.from('ediel_messages').select('*').in('id', [MESSAGE_A, MESSAGE_B, APERAK_A]).order('id')
    expect(error).toBeNull()
    expect((data ?? []).map((row) => requestedEdielCapability(row as never))).toEqual(['energy_sharing', 'energy_sharing', null])
    const mailbox = await q(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'ediel_mailboxes' and column_name = 'last_poll_status'`)
    expect(mailbox).toHaveLength(1)
  })
})
