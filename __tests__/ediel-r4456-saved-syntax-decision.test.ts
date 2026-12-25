// r4456: TR.37, KQ14
// A decided message keeps its outcome when it is processed again, and the durable E66 path accepts
// leading zeros as a technical rejection. The migration runs in PGlite. Its unchanged neighbours
// (reply reader, scope and claim) are declared stubs; the tokenizer and the tables are the real ones.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ message: null as Record<string, unknown> | null, rpc: vi.fn(), endpoint: vi.fn(), record: vi.fn(), ack: vi.fn(), tenant: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: () => { throw Error('undeclared read') } } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: async () => io.message, createEdielMessageEvent: async () => undefined }))
vi.mock('@/lib/ediel/ack/technicalSyntaxAuthority', () => ({ readEdielTechnicalSourceEndpoint: io.endpoint, recordEdielTechnicalSyntaxDecision: io.record,
  captureEdielTechnicalSyntaxAckEvidence: async () => ({}), technicalSyntaxAckQualification: () => ({ syntaxDecision: 'rejected', sourceHash: sha(String(io.message!.raw_payload)) }) }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/core/tenantResolver', () => ({ resolveInboundTenantForMessage: io.tenant }))
vi.mock('@/lib/ediel/core/kernel', () => ({ createCanonicalAckMessage: io.ack }))
vi.mock('@/lib/ediel/ack/prepareSourceAckDraft', () => ({ prepareSourceAckDraft: async () => ({ kind: 'draft', draft: { messageFamily: 'CONTRL' } }) }))

import { prepareDurableE66TechnicalRejection } from '@/lib/ediel/ack/durableE66TechnicalRejection'
import { INBOUND_SERVICE_CHECK_MODES } from '@/lib/ediel/core/inboundServiceChecks'
import { resolveCanonicalRuntimeDecisionWithRegistry } from '@/lib/ediel/core/runtimeDecision'
import { inboundServiceModesForSource } from '@/lib/ediel/core/savedSyntaxDecision'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { source as prodatSource } from './fixtures/prodat-identity'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'

const sha = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')
const uid = (n: number) => `37000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uid(1), B = uid(2), actor = uid(3), source = uid(4), mailbox = uid(5), lease = uid(6), ack = uid(7)
const ZERO = 'numeric_field_leading_zero'
const schema = readFileSync('supabase/schema.sql', 'utf8')
const part = (start: string, end: string) => { const i = schema.indexOf(start); if (i < 0) throw Error(start); return schema.slice(i, schema.indexOf(end, i) + end.length) }
const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')
const SUBJECT = '20261228600000_ediel_leading_zero_rejection_and_saved_syntax_decision.sql'
let db: PGlite

const valid = energyHandoffMessage()
const segments = (raw: string) => raw.replaceAll('\n', '').replace("UNA:+.? '", '').split("'").filter(Boolean)
/** Rebuilds the trailer count after a change, so that only the intended fault is left. */
const e66 = (change: (lines: string[]) => string[] = lines => lines, unt: (count: number) => string = String, unz = '1') => {
  const body = change(segments(valid.raw_payload!).slice(0, -2))
  return "UNA:+.? '" + [...body, `UNT+${unt(body.length)}+1`, `UNZ+${unz}+260831181101`].map(line => `${line}'`).join('')
}
const withAmount = (value: string) => e66(lines => lines.flatMap(line => line.startsWith('SEQ+') ? [line, `MOA+9:${value}`] : [line]))
const e66Message = (raw: string, company = A) => ({ ...valid, id: source, company_id: company, raw_payload: raw }) as EdielMessageRow

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_e66_intake; CREATE SCHEMA gridex_ediel_technical_ack; CREATE SCHEMA gridex_utilts_binding; CREATE SCHEMA gridex_received_sources;
    CREATE TABLE public.ediel_messages(id uuid PRIMARY KEY,company_id uuid,environment text,direction text,message_family text,raw_payload text,related_message_id uuid,ack_outcome text,status text);
    CREATE TABLE public.replies(ack uuid PRIMARY KEY,payload jsonb);
    CREATE FUNCTION gridex_utilts_binding.lock_storage_graph_v1() RETURNS void LANGUAGE sql AS 'SELECT';
    CREATE FUNCTION gridex_e66_intake.require_dispatch_scope(c uuid,e text,b uuid,a uuid) RETURNS void LANGUAGE sql AS 'SELECT';
    CREATE FUNCTION gridex_ediel_technical_ack.read_persisted_contrl_v2(c uuid,env text,ack_id uuid,actor uuid,phase text) RETURNS jsonb LANGUAGE sql AS 'SELECT payload FROM public.replies WHERE ack=ack_id';`)
  await db.exec(part('CREATE TABLE gridex_e66_intake.work (', '\n);'))
  await db.exec('ALTER TABLE gridex_e66_intake.work ADD PRIMARY KEY(source_id)')
  await db.exec(part('CREATE TABLE gridex_ediel_technical_ack.syntax_facets (', '\n);'))
  await db.exec(part('CREATE TABLE gridex_received_sources.validation_assessments (', '\n);'))
  await db.exec(part('CREATE FUNCTION gridex_utilts_binding.wire_tokens_by_split_v1(', "END $$;"))
  await db.exec(part('CREATE FUNCTION gridex_utilts_binding.wire_tokens_v1(', "END $_$;"))
  await db.exec(`CREATE FUNCTION gridex_e66_intake.require_registration_rejection_claim_v1(p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid)
    RETURNS gridex_e66_intake.work LANGUAGE sql AS 'SELECT w FROM gridex_e66_intake.work w WHERE w.source_id=p_source'`)
  await db.exec(migration('20261126040035_complete_durable_e66_technical_syntax_rejection.sql'))
  await db.exec(migration(SUBJECT))
}, 120_000)
afterAll(async () => { await db.close() })

const asService = <T>(sql: string, values: unknown[]) => db.transaction(async tx => { await tx.exec('SET LOCAL ROLE service_role'); return (await tx.query<T>(sql, values)).rows })
const store = (raw: string, company: string | null = A) => db.query(
  `INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_family,raw_payload,status) VALUES($1,$2,'test','inbound','UTILTS',$3,'received')`, [source, company, raw])
const facts = (syntaxDecision: string, reasonCodes: string[] = []) => JSON.stringify({ version: 1, owner: 'canonical-runtime-syntax-v1', syntaxDecision, reasonCodes })
const facet = (raw: string, decision: string, codes: string[] = [], company = A, environment = 'test') => db.query(
  `INSERT INTO gridex_ediel_technical_ack.syntax_facets(source_message_id,company_id,environment,payload_sha256,facts_text,facts_hash) VALUES($1,$2,$3,$4,$5,$6)`,
  [source, company, environment, sha(raw), facts(decision, codes), sha(facts(decision, codes))])
const assessment = (raw: string, decision: string) => db.query(
  `INSERT INTO gridex_received_sources.validation_assessments(source_message_id,company_id,environment,source_payload_hash,facts_text,facts_hash) VALUES($1,$2,'test',$3,$4,$5)`,
  [source, A, sha(raw), facts(decision), sha(facts(decision))])
const reply = (change: Record<string, unknown> = {}) => {
  const r = { id: ack, company: A, environment: 'test', family: 'CONTRL', outcome: 'positive', status: 'sent', ...change }
  return db.query(`INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_family,related_message_id,ack_outcome,status) VALUES($1,$2,$3,'outbound',$4,$5,$6,$7)`,
    [r.id, r.company, r.environment, r.family, source, r.outcome, r.status])
}
const decided = async (raw: string) => (await asService<{ v: boolean }>('SELECT public.gridex_ediel_source_decided_without_zero_rule_v1($1,$2) v', [source, sha(raw)]))[0].v

beforeEach(async () => {
  await db.exec('TRUNCATE public.ediel_messages,public.replies,gridex_ediel_technical_ack.syntax_facets,gridex_received_sources.validation_assessments,gridex_e66_intake.work CASCADE')
  for (const mock of [io.rpc, io.endpoint, io.record, io.ack, io.tenant]) mock.mockReset()
  io.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name !== 'gridex_ediel_source_decided_without_zero_rule_v1') throw Error(`undeclared rpc ${name}`)
    const [found] = await asService<{ v: boolean }>(`SELECT public.${name}($1,$2) v`, [args.p_source_message_id, args.p_payload_sha256])
    return { data: found.v, error: null }
  })
  io.endpoint.mockImplementation(async () => ({ companyId: A, environment: 'test', sourceHash: sha(String(io.message!.raw_payload)) }))
  io.ack.mockImplementation(async ({ outcome }: { outcome: string }) => ({ id: ack, status: 'sent', company_id: A, environment: 'test', direction: 'outbound', message_family: 'CONTRL',
    ack_outcome: outcome, related_message_id: source, raw_payload: 'retained' }))
})

describe('KQ14 the saved decision', () => {
  const raw = withAmount('07')
  it('is found as an accepted receipt decision, an accepted assessment or a positive CONTRL', async () => {
    await store(raw); expect(await decided(raw)).toBe(false)
    await facet(raw, 'accepted'); expect(await decided(raw)).toBe(true)
    await db.exec('DELETE FROM gridex_ediel_technical_ack.syntax_facets'); await assessment(raw, 'rejected'); expect(await decided(raw)).toBe(false)
    await assessment(raw, 'accepted'); expect(await decided(raw)).toBe(true)
    await db.exec('DELETE FROM gridex_received_sources.validation_assessments'); await reply(); expect(await decided(raw)).toBe(true)
  })
  it('a rejection keeps its own reasons: without zeros the rule stays out, with zeros it stays in', async () => {
    await store(raw); await facet(raw, 'rejected', ['unt_count_mismatch']); expect(await decided(raw)).toBe(true)
    await db.exec('DELETE FROM gridex_ediel_technical_ack.syntax_facets')
    // An accepted assessment never overrides the receipt decision.
    await facet(raw, 'rejected', [ZERO]); await assessment(raw, 'accepted'); expect(await decided(raw)).toBe(false)
  })
  it.each([['another company', { company: B }], ['another environment', { environment: 'production' }], ['another reply', { family: 'APERAK' }], ['a negative reply', { outcome: 'negative' }], ['a cancelled reply', { status: 'cancelled' }]])(
    'is not taken from %s', async (_name, change) => { await store(raw); await reply(change); expect(await decided(raw)).toBe(false) })
  it('belongs to the exact bytes and environment', async () => {
    await store(raw); await facet(withAmount('08'), 'accepted'); expect(await decided(raw)).toBe(false); expect(await decided(withAmount('08'))).toBe(false)
    await db.exec('DELETE FROM gridex_ediel_technical_ack.syntax_facets'); await facet(raw, 'accepted', [], A, 'production'); expect(await decided(raw)).toBe(false)
  })
  it('only the server may ask', async () => {
    for (const role of ['anon', 'authenticated']) await expect(db.transaction(async tx => { await tx.exec(`SET LOCAL ROLE ${role}`)
      return tx.query('SELECT public.gridex_ediel_source_decided_without_zero_rule_v1($1,$2)', [source, sha(raw)]) })).rejects.toThrow('permission denied')
  })
  it('is read only when the rule would reject, and a failed read stops', async () => {
    await expect(inboundServiceModesForSource(e66Message(withAmount('7')))).resolves.toBe(INBOUND_SERVICE_CHECK_MODES)
    await expect(inboundServiceModesForSource({ ...e66Message(raw), direction: 'outbound' })).resolves.toBe(INBOUND_SERVICE_CHECK_MODES)
    expect(io.rpc).not.toHaveBeenCalled()
    for (const answer of [{ data: null, error: { message: 'timeout' } }, { data: null, error: null }]) {
      io.rpc.mockResolvedValueOnce(answer); await expect(inboundServiceModesForSource(e66Message(raw))).rejects.toThrow('ediel_saved_syntax_decision_unavailable')
    }
  })
})

describe('KQ14 a message that is processed again', () => {
  const wire = "UNA:+.? 'UNB+UNOC:3+12345:ZZ+54321:ZZ+260930:1200+I'UNH+M+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+D+9'DTM+137:202610011200:203'LIN+1++OBJ:::9'QTY+31:0500'UNT+6+M'UNZ+1+I'"
  const run = async () => {
    io.message = { ...prodatSource(wire), id: source, company_id: A, message_family: 'OTHER' } as unknown as Record<string, unknown>
    await processInboundEdielMessage({ actorUserId: actor, edielMessageId: source })
    return { recorded: io.record.mock.lastCall?.[0], reply: io.ack.mock.lastCall?.[0].outcome }
  }
  it('gets a negative CONTRL when nothing was decided before', async () => {
    await store(wire)
    expect(await run()).toEqual({ recorded: expect.objectContaining({ syntaxDecision: 'rejected', reasonCodes: [ZERO] }), reply: 'negative' })
  })
  it('keeps the positive outcome from before the rule', async () => {
    await store(wire); await facet(wire, 'accepted')
    expect(await run()).toEqual({ recorded: expect.objectContaining({ syntaxDecision: 'accepted', reasonCodes: [] }), reply: 'positive' })
  })
  it('gives no receipt when the history cannot be read', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { message: 'timeout' } })
    await expect(run()).rejects.toThrow('ediel_saved_syntax_decision_unavailable'); expect(io.ack).not.toHaveBeenCalled()
  })
  it('the runtime decision continues to the application check, with the same outcome as before the rule', async () => {
    const decide = (raw: string) => resolveCanonicalRuntimeDecisionWithRegistry(e66Message(raw), {}, { deferInitialUtiltsRuntime: true })
    const raw = e66(undefined, count => `00${count}`)
    await store(raw)
    const fresh = await decide(raw)
    expect(fresh).toMatchObject({ syntaxDecision: 'rejected', applicationDecision: 'not_applicable' })
    await facet(raw, 'accepted')
    const again = await decide(raw), clean = await decide(e66())
    expect(again.syntaxDecision).toBe('accepted')
    expect([again.applicationDecision, again.functionalDecision, again.responsePlan]).toEqual([clean.applicationDecision, clean.functionalDecision, clean.responsePlan])
  })
})

describe('TR.37 the durable E66 path', () => {
  const cases = [
    ['UNT', e66(undefined, count => `0${count}`), 'unt_count_leading_zero'],
    ['UNZ', e66(undefined, String, '01'), 'unz_count_leading_zero'],
    ['a numeric field', withAmount('07'), ZERO],
  ] as const
  const input = (raw: string) => { io.message = e66Message(raw) as unknown as Record<string, unknown>
    return { message: e66Message(raw), actorUserId: actor, companyId: A, environment: 'test' as const, sourceId: source } }
  const finish = async (raw: string, codes: string[], company = A) => {
    await store(raw); await facet(raw, 'rejected', codes)
    await db.query(`INSERT INTO gridex_e66_intake.work(source_id,reception_id,company_id,environment,mailbox_id,mail_id,payload_sha256) VALUES($1,$1,$2,'test',$3,$1,$4)`, [source, A, mailbox, sha(raw)])
    await db.query('INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_family,raw_payload) VALUES($1,$2,$3,$4,$5,$6)', [ack, A, 'test', 'outbound', 'CONTRL', 'reply'])
    await db.query('INSERT INTO public.replies VALUES($1,$2)', [ack, { technicalSyntaxAckEvidence: { syntaxDecision: 'rejected', sourceMessageId: source, sourceHash: sha(raw) },
      ackMessage: { id: ack, related_message_id: source, raw_payload: 'reply', immutable_payload_hash: sha('reply') } }])
    // The caller's role is read as a setting; the definer rights stay with the owner.
    return (await asService<{ v: string }>('SELECT public.gridex_finish_e66_technical_rejection_v1($1,$2,$3,$4,$5,$6,$7) v', [company, 'test', mailbox, source, actor, lease, ack]))[0].v
  }

  it.each(cases)('prepares and saves the rejection for a leading zero in %s', async (_name, raw, code) => {
    await store(raw)
    await expect(prepareDurableE66TechnicalRejection(input(raw))).resolves.toBe(ack)
    expect(io.record).toHaveBeenCalledWith(expect.objectContaining({ syntaxDecision: 'rejected', reasonCodes: [code] }))
    await db.exec('TRUNCATE public.ediel_messages CASCADE')
    await expect(finish(raw, [code])).resolves.toBe(ack)
    expect((await db.query('SELECT phase FROM gridex_e66_intake.work')).rows).toEqual([{ phase: 'technical_rejected' }])
  })
  it('is not selected for a correct message or for one that was accepted before the rule', async () => {
    await expect(prepareDurableE66TechnicalRejection(input(e66()))).resolves.toBeNull()
    const raw = withAmount('07'); await store(raw); await facet(raw, 'accepted')
    await expect(prepareDurableE66TechnicalRejection(input(raw))).resolves.toBeNull(); expect(io.record).not.toHaveBeenCalled()
  })
  it('still accepts a wrong trailer count', async () => { await expect(finish(e66(undefined, () => '999'), ['unt_count_mismatch'])).resolves.toBe(ack) })
  it.each([...cases.map(([name, , code]) => [name, e66(), code] as const), ['a trailer count', e66(), 'unt_count_mismatch'] as const])(
    'the database refuses the reason %s when the bytes do not show it', async (_name, raw, code) => {
      await expect(finish(raw, [code])).rejects.toThrow('e66_technical_rejection_unt_mismatch_required')
      expect((await db.query('SELECT phase FROM gridex_e66_intake.work')).rows).toEqual([{ phase: 'qualification' }])
    })
  it('refuses another recorded reason, and another company', async () => {
    await expect(finish(withAmount('07'), ['service_segment_missing'])).rejects.toThrow('e66_technical_rejection_syntax_receipt_required')
    await db.exec('TRUNCATE public.ediel_messages,public.replies,gridex_ediel_technical_ack.syntax_facets,gridex_e66_intake.work CASCADE')
    await expect(finish(withAmount('07'), [ZERO], B)).rejects.toThrow('e66_technical_rejection_scope_changed')
  })
  it('only the server may call it, and the migration refuses an unknown earlier version', async () => {
    const grants = await db.query<{ role: string }>(`SELECT r role FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,'public.gridex_finish_e66_technical_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,uuid)','EXECUTE')`)
    expect(grants.rows).toEqual([{ role: 'service_role' }])
    await expect(db.exec(migration(SUBJECT))).rejects.toThrow('e66_technical_rejection_prerequisite_changed'); await db.exec('ROLLBACK')
  })
})
