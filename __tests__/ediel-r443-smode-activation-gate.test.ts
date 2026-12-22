// r443: J09, Sak.S01, G17, J10 (R44.3 rad 127, 132, 270, 128)
// Förmågespärren (steg 13) läser bolagets eget lagrade aktiveringsbevis: roll, ändamål,
// kvartsmätning, individuellt prov för PRODAT och APERAK (Z13, Z14, Z15, Z18), provad
// version och giltighetsdag. DGI-beredskap i januari (P26, E2SE6A) och S19-prov i april
// (P27, E2SE7A) är skilda bevis. PGlite kör S-lägets framåtmigreringar ur
// supabase/migrations och läser bevisen genom gridex_ediel_energy_sharing_activation_v1.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  assertEdielFutureCapabilityHeld, edielEnergySharingEvidenceOpens, type EdielCapabilityActivation,
} from '@/lib/ediel/core/futureCapabilityPolicy'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { loadEdielCapabilityActivation, sModeCapabilityActivation, type SModeActivationRow, type SModeRpc } from '@/lib/ediel/energySharing/sMode'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import {
  activate, at, companyA, companyB, createSmodeDb, evidence, operatorA, operatorB, outsider, platformAdmin, rows,
} from './helpers/smodeDb'

const LAW_BEFORE = '2026-12-31T22:59:59Z' // 23:59:59 CET 31 december 2026
const LAW_AT = '2026-12-31T23:00:00Z' // 00:00 CET 1 januari 2027
const B_BEFORE = '2027-01-14T22:59:59Z' // 23:59:59 CET 14 januari
const B_AT = '2027-01-14T23:00:00Z' // 00:00 CET 15 januari
const DST = '2027-03-28T01:30:00Z' // 03:30 CEST 28 mars, dagen för sommartid
const BEFORE = '2027-03-31T21:59:59Z' // 23:59:59 CEST 31 mars
const MIDNIGHT = '2027-03-31T22:00:00Z' // 00:00 CEST 1 april
const AFTER = '2027-06-01T08:00:00Z'
const MISSING = 'ediel_energy_sharing_activation_held:activation_evidence_missing'
let db: PGlite
const ids: Record<string, string> = {}

const rpcAt = (now: string): SModeRpc => async (fn, args) => {
  const keys = Object.keys(args)
  try {
    const data = await at(db, now, `SELECT public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) result`, keys.map(k => args[k]))
    return { data, error: null }
  } catch (error) {
    return { data: null, error: { message: (error as Error).message } }
  }
}
const load = (now: string, companyId = companyA, actorUserId = operatorA, environment: 'test' | 'production' = 'test') =>
  loadEdielCapabilityActivation(rpcAt(now), { companyId, actorUserId, environment, at: now })
const gate = (now: string, activation: EdielCapabilityActivation) => () =>
  assertEdielFutureCapabilityHeld('energy_sharing', stockholmDateForInstant(now), activation)
const policyHeld = (now: string, activation: EdielCapabilityActivation) => {
  try {
    resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: 'Z13', direction: 'outbound', referenceDate: stockholmDateForInstant(now),
      requestedCapability: 'energy_sharing', capabilityActivation: activation })
    return false
  } catch (error) {
    return /ediel_energy_sharing_activation_held/.test(String((error as Error).message))
  }
}

beforeAll(async () => { db = await createSmodeDb() }, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`DELETE FROM public.ediel_energy_sharing_s_events; DELETE FROM public.ediel_energy_sharing_s_activations;`)
  // Bolag A har både januaribeviset (P26) och aprilbeviset (P27). Bolag B har inget.
  ids.aP26 = String((await activate(db, companyA, '11111', '2026-12-01T10:00:00Z', evidence('11111', '2027-01-01', 'P26'))).id)
  ids.aP27 = String((await activate(db, companyA, '11111', '2027-03-01T10:00:00Z', evidence('11111', '2027-04-01', 'P27'))).id)
})

describe('förmågespärren läser bolagets lagrade aktiveringsbevis', { timeout: 30_000 }, () => {
  it('godkänt bolag: januaribeviset gäller från 1 januari 00:00, aprilbeviset från 1 april 00:00, aldrig tidigare', async () => {
    const before = await load(LAW_BEFORE)
    expect(before).toMatchObject({ dgiRoleVerified: false, companyId: companyA, evidence: null })
    expect(gate(LAW_BEFORE, before)).toThrow('ediel_energy_sharing_activation_held:before_effective_date')
    for (const [instant, id, code] of [[LAW_AT, ids.aP26, 'E2SE6A'], [DST, ids.aP26, 'E2SE6A'], [BEFORE, ids.aP26, 'E2SE6A'],
      [MIDNIGHT, ids.aP27, 'E2SE7A'], [AFTER, ids.aP27, 'E2SE7A']] as const) {
      const activation = await load(instant)
      expect(activation).toMatchObject({ dgiRoleVerified: true, companyId: companyA, environment: 'test',
        evidence: { activationId: id, companyId: companyA, testedAssociationCode: code, role: 'DGI', purpose: 'energy_sharing', quarterMeteringVerified: true } })
      expect(gate(instant, activation)).not.toThrow()
      expect(policyHeld(instant, activation)).toBe(false)
    }
  })

  it('bolag utan bevis hålls vid och efter varje gräns, också när ett annat bolag har bevis', async () => {
    for (const instant of [LAW_AT, B_AT, BEFORE, MIDNIGHT, AFTER]) {
      const activation = await load(instant, companyB, operatorB)
      expect(activation).toEqual({ dgiRoleVerified: false, companyId: companyB, environment: 'test', evidence: null })
      expect(gate(instant, activation)).toThrow(MISSING)
      expect(policyHeld(instant, activation)).toBe(true)
      // Bara en flagga, utan bolagets bevis, släpper inte heller.
      expect(gate(instant, { dgiRoleVerified: true, companyId: companyB, environment: 'test' })).toThrow(MISSING)
    }
    expect(await rpcAt(AFTER)('gridex_ediel_energy_sharing_activation_v1', { p_company_id: companyB, p_actor_user_id: operatorB, p_environment: 'test' }))
      .toEqual({ data: [], error: null })
  })

  it('ett annat bolags bevis öppnar aldrig och kan inte läsas över bolagsgränsen', async () => {
    const own = await load(AFTER)
    expect(gate(AFTER, own)).not.toThrow()
    // A:s bevis prövat för B (eller för en annan miljö) håller.
    for (const borrowed of [{ ...own, companyId: companyB }, { ...own, environment: 'production' },
      { ...own, evidence: { ...own.evidence!, companyId: companyB } }]) {
      expect(edielEnergySharingEvidenceOpens(borrowed, stockholmDateForInstant(AFTER))).toBe(false)
      expect(gate(AFTER, borrowed)).toThrow(MISSING)
      expect(policyHeld(AFTER, borrowed)).toBe(true)
    }
    // Databasen lämnar bara ut bevis till bolagets egen behöriga användare.
    for (const [company, actor] of [[companyA, operatorB], [companyA, outsider], [companyB, operatorA]]) {
      await expect(load(AFTER, company, actor)).rejects.toThrow('ediel_smode_forbidden')
    }
    const listed = (await rpcAt(AFTER)('gridex_ediel_energy_sharing_activation_v1',
      { p_company_id: companyA, p_actor_user_id: operatorA, p_environment: 'test' })).data as SModeActivationRow[]
    expect(listed.map(row => [row.company_id, row.edition])).toEqual([[companyA, 'P26'], [companyA, 'P27']])
    // Bevis i testmiljön öppnar inte produktion.
    const production = await load(AFTER, companyA, operatorA, 'production')
    expect(production).toMatchObject({ dgiRoleVerified: false, evidence: null })
    expect(gate(AFTER, production)).toThrow(MISSING)
  })

  it('bevisets egen dag och version styr: B:s januaribevis från 15 januari gäller bara till 31 mars', async () => {
    await activate(db, companyB, '22222', '2027-01-02T10:00:00Z', evidence('22222', '2027-01-15', 'P26'))
    const day = await load(B_BEFORE, companyB, operatorB)
    expect(day.dgiRoleVerified).toBe(false)
    expect(gate(B_BEFORE, day)).toThrow(MISSING)
    for (const instant of [B_AT, DST, BEFORE]) {
      const open = await load(instant, companyB, operatorB)
      expect(open).toMatchObject({ dgiRoleVerified: true, companyId: companyB, evidence: { companyId: companyB, testedAssociationCode: 'E2SE6A' } })
      expect(gate(instant, open)).not.toThrow()
    }
    // Från 1 april gäller E2SE7A; januaribeviset (E2SE6A) är inget S19-prov.
    for (const instant of [MIDNIGHT, AFTER]) {
      const closed = await load(instant, companyB, operatorB)
      expect(closed).toMatchObject({ dgiRoleVerified: false, evidence: null })
      expect(gate(instant, closed)).toThrow(MISSING)
    }
  })

  it('varje beviskrav prövas: roll, ändamål, kvart, prov, meddelanden, version, dag och återkallelse', async () => {
    const own = await load(AFTER)
    const e = own.evidence!
    for (const evidencePatch of [{ role: 'DDQ' }, { purpose: 'history' }, { quarterMeteringVerified: false }, { testedFamilies: ['PRODAT'] },
      { testedMessages: ['Z13', 'Z14', 'Z15'] }, { testedAssociationCode: 'E2SE6A' }, { effectiveFrom: '2027-06-02' }, { revoked: true }]) {
      const changed = { ...own, evidence: { ...e, ...evidencePatch } }
      expect(edielEnergySharingEvidenceOpens(changed, stockholmDateForInstant(AFTER))).toBe(false)
      expect(gate(AFTER, changed)).toThrow(MISSING)
    }
    expect(gate(AFTER, { ...own, dgiRoleVerified: false })).toThrow(MISSING)
  })

  it('återkallat aprilbevis stänger spärren; dubbelkörning ger samma utfall och skriver ingenting', async () => {
    const before = { activations: (await rows(db, 'ediel_energy_sharing_s_activations')).length, events: (await rows(db, 'ediel_energy_sharing_s_events')).length }
    const first = await load(MIDNIGHT)
    const second = await load(MIDNIGHT)
    expect(second).toEqual(first)
    expect({ activations: (await rows(db, 'ediel_energy_sharing_s_activations')).length, events: (await rows(db, 'ediel_energy_sharing_s_events')).length })
      .toEqual(before)
    await at(db, AFTER, `SELECT to_jsonb(public.gridex_ediel_smode_revoke_activation_v1($1,$2,'test','P27')) result`, [companyA, platformAdmin])
    for (let run = 0; run < 2; run += 1) {
      const revoked = await load(AFTER)
      // Januaribeviset kvarstår men gäller inte efter 31 mars.
      expect(revoked).toMatchObject({ dgiRoleVerified: false, evidence: null })
      expect(gate(AFTER, revoked)).toThrow(MISSING)
    }
  })

  it('S-lägets egen aktivering godtar bara aprilbeviset och aldrig före 1 april 00:00', async () => {
    const listed = (await rpcAt(AFTER)('gridex_ediel_energy_sharing_activation_v1',
      { p_company_id: companyA, p_actor_user_id: operatorA, p_environment: 'test' })).data as SModeActivationRow[]
    const [p26, p27] = listed
    const scope = { companyId: companyA, environment: 'test' }
    expect(sModeCapabilityActivation(p26, BEFORE, scope).dgiRoleVerified).toBe(false)
    expect(sModeCapabilityActivation(p26, AFTER, scope).dgiRoleVerified).toBe(false)
    expect(sModeCapabilityActivation(p27, BEFORE, scope).dgiRoleVerified).toBe(false)
    expect(gate(BEFORE, sModeCapabilityActivation(p27, BEFORE, scope))).toThrow(MISSING)
    expect(gate(MIDNIGHT, sModeCapabilityActivation(p27, MIDNIGHT, scope))).not.toThrow()
    expect(gate(MIDNIGHT, sModeCapabilityActivation(p27, MIDNIGHT, { companyId: companyB, environment: 'test' }))).toThrow(MISSING)
  })
})
