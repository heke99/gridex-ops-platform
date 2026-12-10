// ediel-defect: G2-D-OMBUD-AVTAL
// EDI-avtal 2026 §2.2, AGT s. 9 och beslut D7: ombud bara med EDI-avtal, mandat
// per roll och Svk-godkännande, och ny AGT när ombudsstatus ändras. Kör de
// riktiga SQL-funktionerna i PGlite med syntetiska data; bara Supabase-transporten är ersatt.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Row) => rpc(name, args), from: () => { throw Error('from not expected') } } }))

import {
  createTransportAgentRelation,
  setTransportAgentAgreement,
  setTransportAgentStatus,
  transportAgentAgreementGaps,
} from '@/lib/ediel/tenant/transportAgentAgreement'

const db = () => port.db as PGlite
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uid(1), companyB = uid(2), ownActor = uid(41), agentActor = uid(42), otherAgent = uid(43), noIdActor = uid(44), actorUser = uid(5)

async function rpc(name: string, args: Row) {
  const keys = Object.keys(args)
  if (!/^gridex_[a-z0-9_]+$/.test(name) || keys.some((key) => !/^p_[a-z_]+$/.test(key))) throw Error(`Unexpected RPC ${name}`)
  await db().exec('BEGIN;SET LOCAL ROLE service_role')
  try {
    const result = await db().query<{ result: unknown }>(`SELECT public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')}) result`, keys.map((key) => args[key]))
    await db().exec('COMMIT')
    return { data: JSON.parse(JSON.stringify(result.rows[0].result ?? null)), error: null }
  } catch (error) {
    await db().exec('ROLLBACK')
    return { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
  }
}

const relations = async () => (await db().query<Row>(`SELECT * FROM tenant_counterparty_relations ORDER BY valid_from`)).rows
const invalidations = async () => (await db().query<Row>(`SELECT * FROM ediel_retest_invalidations ORDER BY created_at`)).rows
const readiness = async () => (await db().query<Row>(`SELECT company_id, needs_retest, invalidation_source FROM ediel_agt_readiness ORDER BY company_id`)).rows

const complete = (relationId: string, roles = ['DDQ']) => setTransportAgentAgreement({
  companyId: companyA, relationId, ediAgreementReference: 'EDI-avtal 2026 nr 17', ediAgreementSignedOn: '2026-11-20',
  mandateRoles: roles, mandateScope: 'PRODAT och UTILTS för leverantörsbyten', svkApprovedOn: '2026-12-01', svkApprovalReference: 'Svk 2026-123', actorUserId: actorUser,
})

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE TABLE public.companies (id uuid PRIMARY KEY);
    CREATE TABLE public.platform_actor_identifiers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL, identifier_type text NOT NULL, identifier_value text NOT NULL);
    CREATE TABLE public.tenant_actor_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, environment text NOT NULL, actor_id uuid NOT NULL, role_code text NOT NULL);
    CREATE TABLE public.tenant_counterparty_relations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES public.companies(id), environment text NOT NULL CHECK (environment IN ('test','production')),
      counterparty_actor_id uuid NOT NULL, relation_type text NOT NULL, is_enabled boolean NOT NULL DEFAULT false,
      valid_from timestamptz NOT NULL DEFAULT now(), valid_to timestamptz, UNIQUE (company_id, environment, counterparty_actor_id, relation_type, valid_from));
    ALTER TABLE public.tenant_counterparty_relations ENABLE ROW LEVEL SECURITY;
    CREATE TABLE public.ediel_agt_readiness (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, actor_role text NOT NULL, message_family text NOT NULL,
      needs_retest boolean NOT NULL DEFAULT false, retest_reason text, invalidated_at timestamptz, invalidated_by uuid, invalidation_source text,
      updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.ediel_retest_invalidations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, actor_role text, message_family text,
      source_type text NOT NULL, source_id uuid, reason text NOT NULL, created_by uuid, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
  `)
  await db().exec(readFileSync('supabase/migrations/20261208722000_ediel_transport_agent_agreement.sql', 'utf8'))
  await db().query(`INSERT INTO companies VALUES ($1),($2)`, [companyA, companyB])
  await db().query(`INSERT INTO platform_actor_identifiers(actor_id, identifier_type, identifier_value) VALUES ($1,'EdielId','10001'),($2,'EdielId','10002'),($3,'EdielId','10003')`, [ownActor, agentActor, otherAgent])
  await db().query(`INSERT INTO tenant_actor_roles(company_id, environment, actor_id, role_code) VALUES ($1,'test',$2,'DDQ'),($3,'test',$4,'DDQ')`, [companyA, ownActor, companyB, ownActor])
}, 60_000)

afterAll(async () => { await db().close() })
beforeEach(async () => {
  await db().exec('DELETE FROM tenant_counterparty_relations; DELETE FROM ediel_retest_invalidations; DELETE FROM ediel_agt_readiness')
  await db().query(`INSERT INTO ediel_agt_readiness(company_id, actor_role, message_family) VALUES ($1,'DDQ','PRODAT'),($2,'DDQ','PRODAT')`, [companyA, companyB])
})

describe('ombudets avtal', () => {
  it('visar vad som saknas för ett aktivt ombud', () => {
    expect(transportAgentAgreementGaps({ edi_agreement_reference: null, edi_agreement_signed_on: null, mandate_roles: [], svk_approved_on: null }))
      .toEqual(['EDI-avtal', 'mandat per roll', 'Svk-godkännande'])
    expect(transportAgentAgreementGaps({ edi_agreement_reference: 'X', edi_agreement_signed_on: '2026-11-20', mandate_roles: ['DDQ'], svk_approved_on: '2026-12-01' })).toEqual([])
  })

  it('ett nytt ombud skapas inaktivt och kräver en annan aktör med Ediel-id', async () => {
    const id = await createTransportAgentRelation({ companyId: companyA, environment: 'test', counterpartyActorId: agentActor, validFrom: '2026-12-08T10:00:00Z', actorUserId: actorUser })
    expect(await relations()).toEqual([expect.objectContaining({ id, company_id: companyA, relation_type: 'ediel_transport_agent', is_enabled: false, mandate_roles: [] })])
    await expect(createTransportAgentRelation({ companyId: companyA, environment: 'test', counterpartyActorId: noIdActor, validFrom: '2026-12-08T10:00:00Z', actorUserId: actorUser }))
      .rejects.toThrow(/actor_without_ediel_id/)
    await expect(createTransportAgentRelation({ companyId: companyA, environment: 'test', counterpartyActorId: ownActor, validFrom: '2026-12-08T10:00:00Z', actorUserId: actorUser }))
      .rejects.toThrow(/not_distinct/)
    await expect(createTransportAgentRelation({ companyId: '', environment: 'test', counterpartyActorId: agentActor, validFrom: '2026-12-08T10:00:00Z', actorUserId: actorUser }))
      .rejects.toThrow(/company_required/)
  })

  it('kan inte aktiveras utan EDI-avtal, mandat och Svk-godkännande', async () => {
    const id = await createTransportAgentRelation({ companyId: companyA, environment: 'test', counterpartyActorId: agentActor, validFrom: '2026-12-08T10:00:00Z', actorUserId: actorUser })
    await expect(setTransportAgentStatus({ companyId: companyA, relationId: id, enabled: true, reason: 'Nytt ombud', actorUserId: actorUser }))
      .rejects.toThrow(/agreement_incomplete/)
    // Ett direkt skrivfel med tjänsterollen stoppas också av triggern.
    await expect(db().query(`UPDATE tenant_counterparty_relations SET is_enabled = true WHERE id = $1`, [id])).rejects.toThrow(/agreement_incomplete/)
    expect(await invalidations()).toHaveLength(0)
    expect((await readiness()).every((row) => row.needs_retest === false)).toBe(true)
  })

  it('mandatet gäller bara bolagets egna roller, och Svk-godkännande kräver referens', async () => {
    const id = await createTransportAgentRelation({ companyId: companyA, environment: 'test', counterpartyActorId: agentActor, validFrom: '2026-12-08T10:00:00Z', actorUserId: actorUser })
    await expect(complete(id, ['DDQ', 'DGI'])).rejects.toThrow(/mandate_role_unknown:DGI/)
    await expect(setTransportAgentAgreement({ companyId: companyA, relationId: id, ediAgreementReference: 'A', ediAgreementSignedOn: '2026-11-20', mandateRoles: ['ddq'],
      mandateScope: null, svkApprovedOn: '2026-12-01', svkApprovalReference: ' ', actorUserId: actorUser })).rejects.toThrow(/svk_reference_required/)
    expect(await complete(id, ['ddq', ' DDQ '])).toEqual({ relationId: id, mandateRoles: ['DDQ'], agtRequired: false })
    await expect(setTransportAgentAgreement({ companyId: companyB, relationId: id, ediAgreementReference: 'A', ediAgreementSignedOn: null, mandateRoles: [],
      mandateScope: null, svkApprovedOn: null, svkApprovalReference: null, actorUserId: actorUser })).rejects.toThrow(/not_in_company/)
  })

  it('aktivering och avaktivering kräver ny AGT i det egna bolaget', async () => {
    const id = await createTransportAgentRelation({ companyId: companyA, environment: 'test', counterpartyActorId: agentActor, validFrom: '2026-12-08T10:00:00Z', actorUserId: actorUser })
    await complete(id)
    expect(await setTransportAgentStatus({ companyId: companyA, relationId: id, enabled: true, reason: 'Avtal klart', actorUserId: actorUser }))
      .toEqual({ relationId: id, enabled: true, changed: true, agtRequired: true })
    expect(await readiness()).toEqual([
      { company_id: companyA, needs_retest: true, invalidation_source: 'ombud_status_change' },
      { company_id: companyB, needs_retest: false, invalidation_source: null },
    ])
    expect(await invalidations()).toEqual([expect.objectContaining({ company_id: companyA, source_type: 'ombud_status_change', source_id: id, created_by: actorUser })])
    // Samma status igen är ingen ändring.
    expect((await setTransportAgentStatus({ companyId: companyA, relationId: id, enabled: true, reason: 'igen', actorUserId: actorUser })).changed).toBe(false)
    expect(await invalidations()).toHaveLength(1)
    await setTransportAgentStatus({ companyId: companyA, relationId: id, enabled: false, reason: 'Avtalet upphör', actorUserId: actorUser })
    expect(await invalidations()).toHaveLength(2)
    expect((await relations())[0]).toMatchObject({ is_enabled: false })
  })

  it('ändrat mandat på ett aktivt ombud kräver ny AGT; ett andra aktivt ombud avvisas', async () => {
    await db().query(`INSERT INTO tenant_actor_roles(company_id, environment, actor_id, role_code) VALUES ($1,'test',$2,'DGI')`, [companyA, ownActor])
    const id = await createTransportAgentRelation({ companyId: companyA, environment: 'test', counterpartyActorId: agentActor, validFrom: '2026-12-08T10:00:00Z', actorUserId: actorUser })
    await complete(id)
    await setTransportAgentStatus({ companyId: companyA, relationId: id, enabled: true, reason: 'Avtal klart', actorUserId: actorUser })
    expect((await complete(id, ['DDQ'])).agtRequired).toBe(false)
    expect(await invalidations()).toHaveLength(1)
    expect((await complete(id, ['DDQ', 'DGI'])).agtRequired).toBe(true)
    expect(await invalidations()).toHaveLength(2)
    const second = await createTransportAgentRelation({ companyId: companyA, environment: 'test', counterpartyActorId: otherAgent, validFrom: '2026-12-09T10:00:00Z', actorUserId: actorUser })
    await setTransportAgentAgreement({ companyId: companyA, relationId: second, ediAgreementReference: 'B', ediAgreementSignedOn: '2026-11-20', mandateRoles: ['DDQ'],
      mandateScope: null, svkApprovedOn: '2026-12-01', svkApprovalReference: 'Svk B', actorUserId: actorUser })
    await expect(setTransportAgentStatus({ companyId: companyA, relationId: second, enabled: true, reason: 'Byte', actorUserId: actorUser })).rejects.toThrow(/ambiguous/)
    // Ett aktivt ombud kan inte få avtalsfälten tömda.
    await expect(setTransportAgentAgreement({ companyId: companyA, relationId: id, ediAgreementReference: null, ediAgreementSignedOn: null, mandateRoles: ['DDQ'],
      mandateScope: null, svkApprovedOn: '2026-12-01', svkApprovalReference: 'Svk', actorUserId: actorUser })).rejects.toThrow(/agreement_incomplete/)
    await db().query(`DELETE FROM tenant_actor_roles WHERE role_code = 'DGI'`)
  })

  it('aktiveringen tar ett transaktionslås per bolag och miljö före kontrollen; två aktiveringar ger bara ett aktivt ombud', async () => {
    const first = await createTransportAgentRelation({ companyId: companyA, environment: 'test', counterpartyActorId: agentActor, validFrom: '2026-12-08T10:00:00Z', actorUserId: actorUser })
    const second = await createTransportAgentRelation({ companyId: companyA, environment: 'test', counterpartyActorId: otherAgent, validFrom: '2026-12-09T10:00:00Z', actorUserId: actorUser })
    await complete(first)
    await complete(second)
    await db().exec('BEGIN;SET LOCAL ROLE service_role')
    try {
      await db().query(`SELECT public.gridex_admin_set_ediel_transport_agent_status_v1($1,$2,true,'Avtal klart',$3)`, [companyA, first, actorUser])
      const locks = await db().query<{ n: number }>(`SELECT count(*)::int n FROM pg_catalog.pg_locks l WHERE l.locktype = 'advisory' AND l.granted
        AND ((l.classid::bigint << 32) | l.objid::bigint)::int = pg_catalog.hashtext('ediel_transport_agent:' || $1 || ':test')`, [companyA])
      expect(locks.rows[0].n).toBe(1)
    } finally { await db().exec('COMMIT') }
    await expect(setTransportAgentStatus({ companyId: companyA, relationId: second, enabled: true, reason: 'Andra', actorUserId: actorUser })).rejects.toThrow(/ambiguous/)
    expect((await relations()).filter((row) => row.is_enabled)).toHaveLength(1)
  })

  it('funktionerna kan inte anropas av authenticated eller anon', async () => {
    for (const role of ['authenticated', 'anon']) {
      await db().exec(`BEGIN;SET LOCAL ROLE ${role}`)
      await expect(db().query(`SELECT public.gridex_admin_set_ediel_transport_agent_status_v1($1,$2,true,'x',null)`, [companyA, uid(9)])).rejects.toThrow(/permission denied/)
      await db().exec('ROLLBACK')
    }
  })
})
