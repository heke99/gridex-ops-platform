// ediel-defect: 27A-GLOBAL, G-S19-ENERGIDELNING-PRODAT, V2-ED-DGI
// ediel-rule: PRODAT-VERSION-SAND, PRODAT-VERSION-MOTTAG, PRODAT-ENERGIDELNING-FORMAGA
//
// Steg 7 (PRODAT 27.A). Facit: regelmatris v55 (regelmatris-v55-omg20-271b3b3921d6) och
// versionsregeln BD-01 med tre perioder:
//   till och med 2027-03-31: sänd E2SE6A, ta emot E2SE6A;
//   2027-04-01–04-14: sänd E2SE7A, ta emot E2SE7A och E2SE6A;
//   från 2027-04-15: sänd E2SE7A, ta emot E2SE7A.
// Fältdata för 27.A aktiveras via perioder i registret; 27.A-guiden certifieras via registret.
// S19 och Z13S–Z18S finns i registret men hålls av förmågan tills DGI-rollen är verifierad.
// Reservplanen prövas i ediel-s7-27a-reservplan.test.ts.
// Syntetiska Ediel-id, mätpunkter och kunder.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: () => { throw new Error('unexpected database access') } } }))

import { buildProdatMessage } from '@/lib/ediel/prodat/buildProdat'
import { renderProdat26A } from '@/lib/ediel/prodat/engine'
import { prodatMessageTypeToken } from '@/lib/ediel/prodat/registry'
import * as guideRegistry from '@/lib/ediel/rulebook/guideRegistry'
import { prodatInboundVersionDecision, selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateRulebookMessage } from '@/lib/ediel/rulebook/validator'
import { wireEdielCapability } from '@/lib/ediel/core/futureCapabilityPolicy'
import * as registry from '@/lib/ediel/rules/registry'
import { selectedAddressFact, selectedInvoiceeFact } from './fixtures/prodat-ud'
import { raw, line, characteristic } from './fixtures/prodat-register'

const DATUM = ['2027-03-31', '2027-04-01', '2027-04-14', '2027-04-15'] as const
type Datum = (typeof DATUM)[number]
/** BD-01: vad Gridex sänder och tar emot per dag. */
const BD01: Record<Datum, { sander: string; tarEmot: readonly string[] }> = {
  '2027-03-31': { sander: 'E2SE6A', tarEmot: ['E2SE6A'] },
  '2027-04-01': { sander: 'E2SE7A', tarEmot: ['E2SE7A', 'E2SE6A'] },
  '2027-04-14': { sander: 'E2SE7A', tarEmot: ['E2SE7A', 'E2SE6A'] },
  '2027-04-15': { sander: 'E2SE7A', tarEmot: ['E2SE7A'] },
}

// Tre bolag: Gridex EL AB (juridiskt id lika med transport-id) och X och Y bakom ombudet.
const OMBUD = '21660'
const BOLAG = [
  { namn: 'Gridex', companyId: '00000000-0000-4000-8000-000000000a01', legal: OMBUD, transport: OMBUD },
  { namn: 'X', companyId: '00000000-0000-4000-8000-000000000a02', legal: '30001', transport: OMBUD },
  { namn: 'Y', companyId: '00000000-0000-4000-8000-000000000a03', legal: '30002', transport: OMBUD },
] as const
const NAT = '54321'
const POINT = '735999888000000017'
const segments = (wire: string) => wire.split("'").map((s) => s.trim())

beforeEach(() => {
  io.rpc.mockReset()
  io.rpc.mockResolvedValue({ data: null, error: null })
})

describe('27A-GLOBAL: fältdata för 27.A i registret', () => {
  it('varje handskriven PRODAT-regel som gäller 2027-03-31 har en period från 2027-04-01', () => {
    expect(guideRegistry.prodatFaltdataSaknas('2027-03-31', '2027-04-01')).toEqual([])
  })

  it('kontrollen hittar en lucka: regler som börjar 2026-04-01 saknas dagen innan', () => {
    expect(guideRegistry.prodatFaltdataSaknas('2026-04-01', '2026-03-31')).toContain('PRODAT-MOTT-217-KOD')
  })

  it('27.A-perioderna citerar 27.A-rader ur den låsta exporten', () => {
    for (const id of registry.allRuleIds()) {
      const rule = registry.getRule(id)
      if (!(rule.scope.familj as readonly string[]).includes('PRODAT') || rule.kategori !== 'falt') continue
      const period = rule.perioder.find((p) => p.giltigFran === '2027-04-01')
      if (!period) continue
      expect(period.matrisId.some((m) => m.startsWith('FK-P27-') || m.startsWith('P27-') || m === period.kalla.matrisId), id).toBe(true)
      expect(period.matrisId.some((m) => m.startsWith('FK-PF-') || m.startsWith('P26-E2SE6A-')), id).toBe(false)
    }
  })

  it('fältkatalograder för 26.A har en 27.A-rad i registret (genererad eller i en handskriven regel)', () => {
    const ids = new Set(registry.allGeneratedRuleIds())
    const iRegistret = (matrisId: string) => ids.has(matrisId) || registry.resolveRuleAlias(`matris:${matrisId}`).length > 0
    const fk26 = [...ids].filter((id) => id.startsWith('FK-PF-') && registry.getRule(id).perioder.at(-1)?.giltigTill === '2027-03-31')
    expect(fk26.length).toBeGreaterThan(2000)
    expect(fk26.filter((id) => !iRegistret(`FK-P27-PF-${id.slice(6)}`))).toEqual([])
    // Raderna som de handskrivna reglerna bär i 26.A har sin 27.A-rad i samma regel.
    for (const id of registry.allRuleIds().filter((ruleId) => registry.getRule(ruleId).kategori === 'falt')) {
      const perioder = registry.getRule(id).perioder
      const p26 = perioder.find((p) => p.giltigTill === '2027-03-31')
      const p27 = perioder.find((p) => p.giltigFran === '2027-04-01')
      if (!p26 || !p27) continue
      for (const m of p26.matrisId.filter((m) => m.startsWith('FK-PF-'))) expect(p27.matrisId, `${id}: ${m}`).toContain(`FK-P27-PF-${m.slice(6)}`)
    }
  })
})

describe('27A-GLOBAL: 27.A-guiden certifieras via registret', () => {
  it('versionsregeln anger certifierad fältmatris och registret bär fältdata över bytet', () => {
    expect(registry.param('PRODAT-VERSION-SAND', 'faltmatris', '2027-04-01T12:00:00Z')).toBe('certifierad')
    for (const family of ['PRODAT', 'APERAK'] as const) {
      const guide = guideRegistry.resolveAuthoritativeEdielGuide({ family, referenceDate: '2027-04-01', associationAssignedCode: family === 'APERAK' ? 'E2SE7A' : null })
      expect(guide).toMatchObject({ guideRevision: '27-A', associationAssignedCode: 'E2SE7A', fieldMatrixStatus: 'certified' })
      expect(() => guideRegistry.assertGuideFieldMatrixCertified(guide)).not.toThrow()
    }
  })

  it('UNH-token tas ur registret och kräver certifierad anvisning', () => {
    expect(prodatMessageTypeToken('26A')).toBe('PRODAT:D:97A:UN:E2SE6A')
    expect(prodatMessageTypeToken('E2SE7A')).toBe('PRODAT:D:97A:UN:E2SE7A')
    expect(() => prodatMessageTypeToken('E2SE5A')).toThrow('prodat_message_version_not_supported')
  })

  it('motorerna har inga datumjämförelser eller versionskonstanter för bytet', () => {
    for (const file of ['lib/ediel/prodat/buildProdat.ts', 'lib/ediel/rulebook/versionSelector.ts', 'lib/ediel/prodat/registry.ts']) {
      const text = readFileSync(path.join(process.cwd(), file), 'utf8')
      expect(text, file).not.toMatch(/E2SE[67]A/)
      expect(text, file).not.toMatch(/[<>]=?\s*'20\d\d-\d\d-\d\d'/)
    }
  })
})

function bygg(bolag: (typeof BOLAG)[number], datum: Datum) {
  return buildProdatMessage({
    companyId: bolag.companyId, role: 'supplier', businessCode: 'Z03', sender: { edielId: bolag.transport }, receiver: { edielId: NAT },
    legalSenderId: bolag.legal, meteringPoint: { id: 'OBJECT' }, customer: { id: 'CUSTOMER', idAgency: '89', name: 'Customer' },
    dates: { createdAt: `${datum}T10:00:00Z`, startDate: '2027-05-01' }, codedAttributes: { Z13: 'Z22' },
    references: { documentReference: 'DOC1', LI: 'CASE', Z05: 'TES', ANJ: 'AUTH' }, environment: 'test', referenceDate: datum,
    dependentConditionFacts: { market: 'electricity', endUserAddressObjects: [selectedAddressFact('OBJECT', bolag.companyId, '9', 'CUSTOMER')],
      invoiceeObjects: [selectedInvoiceeFact('OBJECT', bolag.companyId, '9', 'CUSTOMER')] },
  })
}

describe('27A-GLOBAL: tidsresa, sändning för Gridex, X och Y', () => {
  const fall = BOLAG.flatMap((bolag) => DATUM.map((datum) => [bolag.namn, datum, bolag] as const))

  it.each(fall)('%s sänder %s med versionen ur registret och sitt eget juridiska id', (_namn, datum, bolag) => {
    const built = bygg(bolag, datum)
    const wire = segments(built.rawEdifact)
    expect(wire.find((s) => s.startsWith('UNH+'))).toBe(`UNH+1+PRODAT:D:97A:UN:${BD01[datum].sander}`)
    expect(wire).toContain(`NAD+FR+${bolag.legal}:160:SVK+++++++SE`)
    expect(wire.find((s) => s.startsWith('UNB+'))).toMatch(new RegExp(`^UNB\\+UNOC:3\\+${bolag.transport}`))
    expect(built.validation.ok).toBe(true)
  })

  it.each(fall)('%s: den kanoniska renderaren väljer samma version %s', (_namn, datum, bolag) => {
    const rendered = renderProdat26A({
      context: { code: 'Z03', bgmReference: 'DOC1', transactionReference: 'LI1', senderEdielId: bolag.transport, receiverEdielId: NAT, legalSenderId: bolag.legal,
        legalReceiverId: NAT, customerName: 'Kund', customerId: '199001012385', customerIdCodeListQualifier: 'SE2', meterPointId: POINT, gridAreaId: 'TES',
        startDate: '2027-05-01', customerAddress: 'Gatan 1', customerCity: 'Stad', customerPostalCode: '12345', customerCountry: 'SE', siteAddress: 'Gatan 1',
        siteCity: 'Stad', sitePostalCode: '12345', siteCountry: 'SE', reasonForTransaction: 'Z22', meteringMethod: 'Z03', powerOfAttorneyReference: 'POA', balanceResponsibleId: '11111' },
      portalSnapshot: { reasonForTransaction: 'Z22', meteringMethod: 'Z03' },
      generatedAt: new Date(`${datum}T10:00:00Z`),
    })
    expect(rendered.diagnostics.selectedVersion).toBe(BD01[datum].sander)
    expect(prodatMessageTypeToken(rendered.diagnostics.selectedVersion)).toBe(`PRODAT:D:97A:UN:${BD01[datum].sander}`)
    expect(rendered.segments).toContain(`NAD+FR+${bolag.legal}:160:SVK+++++++SE`)
  })

  it.each(DATUM)('APERAK sänds %s med versionen som gäller vid sändningen, också på ett E2SE6A-original', (datum) => {
    const aperak = selectRulebookVersion({ family: 'APERAK', sourceMessageFamily: 'PRODAT', referenceDate: datum })
    expect(aperak.messageTypeToken).toBe(`APERAK:D:96A:UN:${BD01[datum].sander}`)
  })
})

/** Mottaget Z04L från nätägaren till bolagets juridiska id (NAD+DO), i given version. */
function mottaget(bolag: (typeof BOLAG)[number], version: string) {
  const body = [
    ['NAD', 'FR', [NAT, '160', 'SVK'], '', '', '', '', '', '', 'SE'],
    ['NAD', 'DO', [bolag.legal, '160', 'SVK'], '', '', '', '', '', '', 'SE'],
    line('1', POINT, undefined, '9'), ['DTM', ['92', '202705010000', '203']], ['DTM', ['354', '15', '806']],
    ...characteristic('Z13', 'Z22'), ...characteristic('Z04', 'Z04'),
    ['RFF', ['MG', 'METER']], ['RFF', ['Z05', 'NET']], ['RFF', ['LI', 'CASE']],
    ['NAD', 'UD', ['001', '', '89'], '', 'Synthetic', 'Street', 'City', '', '12345', 'SE'],
    ['NAD', 'Z02', ['54321', '160', 'SVK'], '', '', '', '', '', '', 'SE'],
  ] as const
  return raw(body as never, 'Z04').replace('E2SE6A', version)
}

describe('27A-GLOBAL: tidsresa, mottagning för Gridex, X och Y', () => {
  const fall = BOLAG.flatMap((bolag) => DATUM.flatMap((datum) => (['E2SE6A', 'E2SE7A'] as const).map((version) => [bolag.namn, version, datum, bolag] as const)))

  it.each(fall)('%s tar emot %s %s enligt BD-01', (_namn, version, datum, bolag) => {
    const tillats = BD01[datum].tarEmot.includes(version)
    const beslut = prodatInboundVersionDecision({ version, referenceDate: datum })
    expect(beslut.utfall.status).toBe(tillats ? 'pass' : 'fail')
    if (!tillats) expect(beslut.vidFel).toMatchObject({ typ: 'ERC', kod: '42' })
    const policy = () => resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: 'Z04', subtypeOrReasonCode: 'L', direction: 'inbound',
      referenceDate: datum, associationAssignedCode: version, applicationReference: '23-DDQ-PRODAT' })
    // Läge logg (G-UTGANGEN-VERSION): en version som regeln inte längre tillåter tas emot den första dagen efter
    // fönstret, så länge den föregående perioden tog emot den; före 27.A finns ingen 27.A-guide att ta emot.
    if (version === 'E2SE7A' && datum === '2027-03-31') expect(policy).toThrow()
    else expect(policy().associationAssignedCode).toBe(version)
    const wire = mottaget(bolag, version)
    const result = validateRulebookMessage({ family: 'PRODAT', direction: 'inbound', rawPayload: wire, mode: 'parse', admissionAt: `${datum}T10:00:00Z` })
    if (version === 'E2SE7A' && datum === '2027-03-31') expect(result.ok).toBe(false)
    else expect(result.issues.filter((issue) => issue.code.includes('VERSION') || issue.code.includes('GUIDE'))).toEqual([])
  })
})

describe('G-S19-ENERGIDELNING-PRODAT och V2-ED-DGI: S19 och Z13S–Z18S hålls av förmågan', () => {
  it('registret anger S19 och S-varianterna från 2027-04-01, inget före', () => {
    expect(registry.param('PRODAT-ENERGIDELNING-FORMAGA', 'transaktionstyper', '2027-03-31T12:00:00Z')).toEqual([])
    expect(registry.param('PRODAT-ENERGIDELNING-FORMAGA', 'transaktionstyper', '2027-04-01T12:00:00Z')).toEqual(['S19'])
    expect(registry.param('PRODAT-ENERGIDELNING-FORMAGA', 'varianter', '2027-04-01T12:00:00Z')).toEqual(['Z13S', 'Z14S', 'Z15S', 'Z18S'])
    expect(registry.resolveRuleAlias('err:G-S19-ENERGIDELNING-PRODAT')).toEqual(['PRODAT-ENERGIDELNING-FORMAGA'])
  })

  it.each([
    ['Z13', 'S19'], ['Z14', 'S19'], ['Z15', 'S19'], ['Z18', 'S19'], ['Z13', 'S'], ['Z14', 'Z14S'],
  ])('%s %s från 2027-04-01 identifieras som energidelning', (code, token) => {
    expect(wireEdielCapability({ messageCode: code, subtypeOrReasonCode: token, referenceDate: '2027-04-01' })).toBe('energy_sharing')
    expect(wireEdielCapability({ messageCode: code, subtypeOrReasonCode: token, referenceDate: '2027-03-31' })).toBeNull()
  })

  it('S17 (vanlig datadelning) är aldrig energidelning på tråden', () => {
    expect(wireEdielCapability({ messageCode: 'Z13', subtypeOrReasonCode: 'S17', referenceDate: '2027-04-01' })).toBeNull()
    expect(wireEdielCapability({ messageCode: 'Z13', subtypeOrReasonCode: 'V', referenceDate: '2027-04-01' })).toBeNull()
  })

  it('S19 utanför Z13, Z14, Z15 och Z18 är ingen energidelning (fältets kodlista avgör)', () => {
    expect(wireEdielCapability({ messageCode: 'Z04', subtypeOrReasonCode: 'S19', referenceDate: '2027-04-01' })).toBeNull()
  })

  it.each(['inbound', 'outbound'] as const)('%s Z13S/Z14S hålls av förmågan från 2027-04-01 (ingen APERAK-kod uppfinns)', (direction) => {
    for (const code of ['Z13', 'Z14', 'Z15', 'Z18']) {
      expect(() => resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: code, subtypeOrReasonCode: 'S19', direction, referenceDate: '2027-04-01',
        applicationReference: '23-DGI-PRODAT' })).toThrow(/ediel_energy_sharing_activation_held:activation_evidence_missing/)
    }
  })

  it('före 27.A är S19 en okänd transaktionstyp, inte energidelning', () => {
    expect(() => resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: 'Z13', subtypeOrReasonCode: 'S19', direction: 'inbound', referenceDate: '2027-03-31',
      applicationReference: '23-DGI-PRODAT' })).toThrow(/prodat_subtype_unknown:S19/)
  })
})
