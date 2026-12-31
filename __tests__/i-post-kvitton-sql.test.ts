// OPS-050, OPS-090 och OPS-093 mot hela schemat: kvitton, slutregistrering, bilagedel och bolagsgräns.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const id = (n: number) => `c1000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), kund = id(3), fraga = id(4), brev = id(5), forsok = id(6), annanKund = id(7), okant = id(8)
const FINGER = '2'.repeat(64), RAW = '1'.repeat(64)
let db: PGlite
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const seed = (sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const asRole = async <T>(role: string, sql: string, params: unknown[] = []) => db.transaction(async tx => { await tx.exec(`set local row_security = on; set local role ${role}`); return (await tx.query<T>(sql, params)).rows })
const context = (company: string | null = A) => ({ company_id: company, customer_id: company && kund, request_id: company && fraga })
const booking = (purpose: string, attempt = forsok, company: string | null = A) => ({ version: 1, attempt_id: attempt, status: 'processing', mode: purpose === 'bilaga' ? 'transcription_only' : 'read_only', review_required: true,
  started_at: '2026-12-31T10:00:00.000Z', model: 'modell-x', context: context(company),
  ...(purpose === 'bilaga' ? { input_hash: '3'.repeat(64), raw_source_hash: RAW, source_fingerprint: FINGER, extractor_version: 'v1' } : { source_hash: '4'.repeat(64) }) })
const base = { sender_credible: true, source_fingerprint: FINGER, sender_verification: { status: 'verified', raw_sha256: RAW } }
const automation = { sourceHash: 'x', documentEligibility: { eligible: true } }
const withStage = (purpose: string, stage: unknown) => purpose === 'bilaga' ? { ...base, manual_automation: { ...automation, documentReading: stage } } : { ...base, manual_automation: automation, ai_read_only: stage }
const save = (payload: unknown, message = brev) => rows('update public.manual_inbound_messages set extracted_payload = $2 where id = $1', [message, JSON.stringify(payload)])
const payload = async (message = brev) => (await rows<{ p: Record<string, never> }>('select extracted_payload p from public.manual_inbound_messages where id = $1', [message]))[0].p
const receipts = () => rows('select id, inbound_message_id, company_id, purpose, model, status, reason, input_tokens::int, output_tokens::int, estimated_cost_usd::float8 as cost, result_saved, finished_at is not null as finished from public.manual_mail_model_runs order by id <> \''+id(90)+'\', started_at, id')
const finish = async (purpose: string, result: unknown, attempt = forsok, message = brev, company: string | null = A) => (await asRole<{ r: string }>('service_role', 'select public.gridex_finish_manual_mail_model_run_v1($1, $2, $3, $4, $5) r', [message, purpose, attempt, JSON.stringify(result), company]))[0].r
const done = { status: 'completed', model: 'modell-x', usage: { input_tokens: 200, output_tokens: 100 }, estimated_cost_usd: 0.00007, svar: 'text' }

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec('alter role service_role bypassrls; grant usage on schema public to service_role, authenticated, anon;')
  await seed(`insert into public.companies(id, name) values ('${A}', 'Bolag A'), ('${B}', 'Bolag B');
    insert into public.customers(id, company_id, customer_type, status, customer_number) values ('${kund}', '${A}', 'private', 'active', '1'), ('${annanKund}', '${A}', 'private', 'active', '2')`)
  await db.exec(`insert into public.manual_inbound_messages(id, company_id, from_email, extracted_payload) values ('${okant}', '${A}', 'a@example.invalid', '${JSON.stringify({ ai_read_only: { ...booking('tolkning', id(90)), ...done, model: undefined } })}')`)
  for (const name of ['20270120679950_manual_mail_original_part', '20270120679951_manual_mail_model_runs', '20270120679952_manual_mail_event_source']) await applyForwardMigration(db, name)
}, 600_000)
afterAll(async () => { await db?.close() })
beforeEach(() => seed(`delete from public.manual_mail_model_runs where id <> '${id(90)}'; delete from public.manual_inbound_messages where id <> '${okant}';
  insert into public.manual_inbound_messages(id, company_id, customer_id, request_id, from_email, resolution_status, extracted_payload)
    values ('${brev}', '${A}', '${kund}', '${fraga}', 'svar@example.invalid', 'matched', '${JSON.stringify({ ...base, manual_automation: automation })}')`))

describe('kvitto för varje körning', () => {
  it('äldre körningar får kvitto när migreringen körs, utan gissad modell', async () => {
    expect((await receipts())[0]).toMatchObject({ id: id(90), company_id: A, model: null, status: 'klar', input_tokens: 200, finished: true })
  })
  it.each(['bilaga', 'tolkning'])('%s: bokning, svar och förbrukning', async purpose => {
    await save(withStage(purpose, booking(purpose)))
    expect((await receipts())[1]).toMatchObject({ id: forsok, inbound_message_id: brev, company_id: A, purpose, model: 'modell-x', status: 'startad', result_saved: false, finished: false, cost: null })
    await save(withStage(purpose, { ...booking(purpose), ...done }))
    expect((await receipts())[1]).toMatchObject({ status: 'klar', input_tokens: 200, output_tokens: 100, cost: 0.00007, result_saved: true, finished: true })
  })
  it('ett fel får kvitto med skäl och okänd kostnad är tom, inte noll', async () => {
    await save(withStage('tolkning', booking('tolkning')))
    expect(await finish('tolkning', { status: 'failed', reason: 'timeout' })).toBe('sparad')
    expect((await receipts())[1]).toMatchObject({ status: 'misslyckad', reason: 'timeout', cost: null, input_tokens: null })
    expect((await payload()).ai_read_only).toMatchObject({ status: 'failed', mode: 'read_only', review_required: true })
  })
  it('en ny körning får ett eget kvitto och det gamla ändras inte', async () => {
    await save(withStage('tolkning', { ...booking('tolkning'), ...done }))
    const first = (await receipts())[1]
    await save(withStage('tolkning', booking('tolkning', id(60))))
    await save(withStage('tolkning', { ...booking('tolkning'), status: 'failed', reason: 'timeout' }))
    expect((await receipts()).slice(1)).toEqual([first, expect.objectContaining({ id: id(60), status: 'startad' })])
  })
  it('ett okopplat brev får kvitto utan bolag och kvittot finns kvar när brevet tas bort', async () => {
    await rows('update public.manual_inbound_messages set company_id = null, customer_id = null, request_id = null, resolution_status = \'unmatched\' where id = $1', [brev])
    await save(withStage('bilaga', booking('bilaga', forsok, null)))
    expect(await finish('bilaga', done, forsok, brev, null)).toBe('sparad')
    await rows('delete from public.manual_inbound_messages where id = $1', [brev])
    expect((await receipts())[1]).toMatchObject({ company_id: null, inbound_message_id: null, status: 'klar' })
  })
})

describe('slutregistrering', () => {
  it.each(['bilaga', 'tolkning'])('%s: samtidiga ändringar ligger kvar och svaret kan inte byta underlag', async purpose => {
    await save({ ...withStage(purpose, booking(purpose)), annan_uppgift: 'behåll' })
    expect(await finish(purpose, { ...done, context: context(B), attempt_id: id(61) })).toBe('sparad')
    const saved = await payload() as unknown as { annan_uppgift: string; ai_read_only: unknown; manual_automation: { sourceHash: string; documentReading: unknown } }
    expect(saved).toMatchObject({ annan_uppgift: 'behåll', manual_automation: { sourceHash: 'x' } })
    expect(purpose === 'bilaga' ? saved.manual_automation.documentReading : saved.ai_read_only).toMatchObject({ status: 'completed', svar: 'text', attempt_id: forsok, context: context(),
      completed_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/) })
  })
  it('samma registrering två gånger skriver inte över', async () => {
    await save(withStage('tolkning', booking('tolkning')))
    await finish('tolkning', done)
    const before = [await payload(), await receipts()]
    expect(await finish('tolkning', { status: 'failed', reason: 'timeout' })).toBe('redan_avslutad')
    expect([await payload(), await receipts()]).toEqual(before)
  })
  it.each([['kunden har bytts', `customer_id = '${annanKund}'`], ['bolaget har bytts', `company_id = '${B}', customer_id = null`], ['brevet är inte längre kopplat', "resolution_status = 'ambiguous'"]])(
    'när %s sparas bara kvittot', async (_name, change) => {
      await save(withStage('tolkning', booking('tolkning')))
      await seed(`update public.manual_inbound_messages set ${change} where id = '${brev}'`)
      const before = await payload()
      expect(await finish('tolkning', done)).toBe('bara_kvitto')
      expect(await payload()).toEqual(before)
      expect((await receipts())[1]).toMatchObject({ company_id: A, status: 'klar', input_tokens: 200, result_saved: false })
    })
  it('ett senare försök på samma brev skrivs inte över av det första', async () => {
    await save(withStage('tolkning', booking('tolkning')))
    await save(withStage('tolkning', booking('tolkning', id(62))))
    expect(await finish('tolkning', done)).toBe('bara_kvitto')
    expect((await payload()).ai_read_only).toMatchObject({ attempt_id: id(62), status: 'processing' })
  })
  it('motprov: okänt försök, fel brev och ogiltigt svar nekas', async () => {
    await save(withStage('tolkning', booking('tolkning')))
    await expect(finish('tolkning', done, id(63))).rejects.toThrow('manual_mail_model_run_missing')
    await expect(finish('tolkning', done, forsok, okant)).rejects.toThrow('manual_mail_model_run_missing')
    for (const company of [B, null]) await expect(finish('tolkning', done, forsok, brev, company)).rejects.toThrow('manual_mail_model_run_missing')
    await expect(finish('tolkning', { status: 'processing' })).rejects.toThrow('manual_mail_model_run_invalid')
  })
  it('bara servern kan läsa kvitton och slutregistrera, och servern kan inte ändra kvitton direkt', async () => {
    for (const role of ['anon', 'authenticated']) {
      await expect(asRole(role, 'select * from public.manual_mail_model_runs')).rejects.toThrow(/permission denied/)
      await expect(asRole(role, `select public.gridex_finish_manual_mail_model_run_v1('${brev}', 'tolkning', '${forsok}', '{"status":"failed"}', '${A}')`)).rejects.toThrow(/permission denied/)
      await expect(asRole(role, `select public.gridex_manual_mail_original_part_v1('${brev}', 1, '${A}')`)).rejects.toThrow(/permission denied/)
    }
    await expect(asRole('service_role', 'delete from public.manual_mail_model_runs')).rejects.toThrow(/permission denied/)
    expect((await asRole('service_role', 'select * from public.manual_mail_model_runs')).length).toBeGreaterThan(0)
  })
})

describe('en bilagedel i taget', () => {
  const part = async (n: number, company: string | null = A) => (await asRole<{ r: Array<{ filename: string }> | null }>('service_role', 'select public.gridex_manual_mail_original_part_v1($1, $2, $3) r', [brev, n, company]))[0]?.r
  it('ger bara vald del, visar dubbletter och följer bolagsgränsen', async () => {
    await seed(`update public.manual_inbound_messages set attachments = '[{"mimePart":1,"filename":"a"},{"mimePart":2,"filename":"b"},{"mimePart":3,"filename":"c"},{"mimePart":3,"filename":"d"}]' where id = '${brev}'`)
    expect(await part(2)).toEqual([{ mimePart: 2, filename: 'b' }])
    expect(await part(3)).toHaveLength(2)
    expect(await part(9)).toEqual([])
    expect(await part(2, B)).toBeNull()
    expect(await part(2, null)).toBeNull()
  })
})

describe('bolagsgräns och händelser', () => {
  it('kontrollen av bolagsgränser har inget att anmärka på tabellen, men gör det när klassningen saknas', async () => {
    const gate = readFileSync('scripts/sql/tenant-isolation-invariants.sql', 'utf8').replace(/^\\set.*$/gm, '')
    const breaches = async () => { try { await db.exec(gate); return '' } catch (error) { return (error as Error).message } }
    // Schemaexporten har inga klassningsrader för övriga tabeller, så de räknas upp. Här prövas bara det som grenen lägger till.
    const with_ = await breaches()
    expect(with_).not.toMatch(/manual_mail_model|manual_mail_original|manual_mail_event/)
    expect(await rows("select kind, null_company_meaning is not null as explained from public.platform_table_classification where table_name = 'manual_mail_model_runs'")).toEqual([{ kind: 'mixed', explained: true }])
    await db.exec("begin; delete from public.platform_table_classification where table_name = 'manual_mail_model_runs'")
    expect(await breaches()).toContain('manual_mail_model_runs is not classified')
    await db.exec('rollback')
  })
  it('spärren hittar brevet med primärnyckeln i stället för att läsa hela tabellen, och ett ogiltigt id nekas som förut', async () => {
    const scans = async () => (await rows<{ seq: number; idx: number }>(`select seq_scan::int as seq, idx_scan::int as idx from pg_stat_xact_all_tables where relid = 'public.manual_inbound_messages'::regclass`))[0]
    const add = (source: string) => rows(`insert into public.inbound_operation_events(source_transport, source_id, tenant_resolution_status, evidence, idempotency_key)
      values ('email', $1, 'unmatched', $2, 'plan:' || $1)`, [source, JSON.stringify({ source_fingerprint: FINGER })])
    await db.exec('begin; set local enable_seqscan = off')
    try {
      const before = await scans()
      await add(brev)
      const after = await scans()
      expect(after.seq - before.seq).toBe(0)
      expect(after.idx - before.idx).toBeGreaterThan(0)
    } finally { await db.exec('rollback') }
    await expect(add('inte-ett-id')).rejects.toMatchObject({ code: '22P02' })
  })
  it('en händelse från ett underlag som raden inte längre har nekas, och det aktuella går igenom', async () => {
    const event = (source: string | null) => asRole('service_role', `insert into public.inbound_operation_events(source_transport, source_id, tenant_resolution_status, evidence, idempotency_key)
      values ('email', $1, 'unmatched', $2, 'email:' || $1) on conflict (idempotency_key) do update set evidence = excluded.evidence`, [brev, JSON.stringify(source ? { source_fingerprint: source } : {})])
    await expect(event('9'.repeat(64))).rejects.toThrow('manual_mail_source_changed')
    await event(FINGER)
    await expect(event('9'.repeat(64))).rejects.toThrow('manual_mail_source_changed')
    await event(null)
  })
})
