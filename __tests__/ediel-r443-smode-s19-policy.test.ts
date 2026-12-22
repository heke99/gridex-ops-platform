// r443: J10, D43.1, D43.2, D43.4, D43.5 (R44.3 rad 128, 145, 146, 148, 149)
// Den riktiga kanoniska policyn (resolveCanonicalEdielPolicy) godkänner P 27.A-undertypen S19
// bara från registrets dag (PRODAT-ENERGIDELNING-FORMAGA, 2027-04-01) och bara för det bolag och
// den miljö vars eget aktiveringsbevis öppnar för dagen. Allt annat förblir avvisat.
import { describe, expect, it } from 'vitest'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import type { EdielCapabilityActivation } from '@/lib/ediel/core/futureCapabilityPolicy'

const A = '00000000-0000-4000-8000-0000000000a1'
const B = '00000000-0000-4000-8000-0000000000b2'
const evidence = (over: Partial<NonNullable<EdielCapabilityActivation['evidence']>> = {}): EdielCapabilityActivation => ({
  dgiRoleVerified: true, companyId: A, environment: 'test',
  evidence: { activationId: 'act-a', companyId: A, environment: 'test', role: 'DGI', purpose: 'energy_sharing', quarterMeteringVerified: true,
    testedFamilies: ['PRODAT', 'APERAK'], testedMessages: ['Z13', 'Z14', 'Z15', 'Z18'], testedAssociationCode: 'E2SE7A',
    effectiveFrom: '2027-04-01', revoked: false, ...over },
})
const policy = (code: 'Z13' | 'Z14' | 'Z15' | 'Z18', direction: 'inbound' | 'outbound', referenceDate: string,
  capabilityActivation: EdielCapabilityActivation | null, subtypeOrReasonCode = 'S19') => () => resolveCanonicalEdielPolicy({
  family: 'PRODAT', messageCode: code, direction, referenceDate, subtypeOrReasonCode, capabilityActivation,
  applicationReference: '23-DGI-PRODAT',
  // Mottaget meddelande bär den version som gäller dagen (P 26: E2SE6A, P 27: E2SE7A).
  associationAssignedCode: direction === 'inbound' ? (referenceDate < '2027-04-01' ? 'E2SE6A' : 'E2SE7A') : null,
  mode: direction === 'inbound' ? 'parse' : 'catalog_evidence',
})
const FLOWS = [['Z13', 'outbound'], ['Z14', 'inbound'], ['Z15', 'inbound'], ['Z18', 'outbound']] as const

describe('S19 i den riktiga kanoniska policyn', { timeout: 30_000 }, () => {
  it.each(FLOWS)('%s %s: stängd 2027-03-31 även med bevis, öppen från 2027-04-01 bara med bolagets eget bevis', (code, direction) => {
    expect(policy(code, direction, '2027-03-31', evidence({ testedAssociationCode: 'E2SE6A', effectiveFrom: '2027-01-15' }))).toThrow('prodat_subtype_unknown:S19')
    expect(policy(code, direction, '2027-03-31', evidence())).toThrow('prodat_subtype_unknown:S19')
    for (const day of ['2027-04-01', '2027-04-02', '2027-10-31']) {
      const resolved = policy(code, direction, day, evidence())()
      expect(resolved).toMatchObject({ code, subtype: 'S', transactionReasonCode: 'S19', bilateralRequired: false, direction })
      expect(resolved.guide.guideRevision).toBe('27-A')
      expect(resolved.fieldRules.length).toBeGreaterThan(0)
      // Inget bevis, en flagga utan bevis, annat bolag, annan miljö, återkallat eller P 26-provat: avvisat.
      for (const held of [null, { dgiRoleVerified: true }, { ...evidence(), companyId: B }, { ...evidence(), environment: 'production' as const },
        evidence({ revoked: true }), evidence({ testedAssociationCode: 'E2SE6A' }), ...(day < '2027-04-03' ? [evidence({ effectiveFrom: '2027-04-03' })] : []),
        evidence({ role: 'ESCO' }), evidence({ purpose: 'other' }), evidence({ quarterMeteringVerified: false }),
        evidence({ testedFamilies: ['PRODAT'] }), evidence({ testedMessages: ['Z13', 'Z14', 'Z15'] })]) {
        expect(policy(code, direction, day, held as EdielCapabilityActivation | null)).toThrow('ediel_energy_sharing_activation_held')
      }
    }
  })

  it('gränsen följer Stockholms kalenderdag, också över sommartidens början och slut', () => {
    // 2027-03-28 sommartid börjar; 23:59:59 CEST 31 mars är fortfarande 31 mars.
    expect(stockholmDateForInstant(new Date('2027-03-28T01:30:00Z'))).toBe('2027-03-28')
    expect(stockholmDateForInstant(new Date('2027-03-31T21:59:59Z'))).toBe('2027-03-31')
    expect(stockholmDateForInstant(new Date('2027-03-31T22:00:00Z'))).toBe('2027-04-01')
    expect(stockholmDateForInstant(new Date('2027-10-31T00:30:00Z'))).toBe('2027-10-31')
    expect(policy('Z13', 'outbound', stockholmDateForInstant(new Date('2027-03-31T21:59:59Z')), evidence())).toThrow('prodat_subtype_unknown:S19')
    expect(policy('Z13', 'outbound', stockholmDateForInstant(new Date('2027-03-31T22:00:00Z')), evidence())()).toMatchObject({ subtype: 'S' })
    expect(policy('Z18', 'outbound', stockholmDateForInstant(new Date('2027-10-31T00:30:00Z')), evidence())()).toMatchObject({ subtype: 'S' })
  })

  it('S-svaren och P 26-undertyperna är oförändrade; S18 och okänd S-kod ger ingen S-rätt', () => {
    expect(policy('Z13', 'outbound', '2027-04-01', evidence())().businessResponses).toEqual(['PRODAT:Z14:S', 'PRODAT:Z14:N'])
    expect(policy('Z13', 'outbound', '2027-04-01', evidence(), 'S')()).toMatchObject({ subtype: 'S', transactionReasonCode: 'S19' })
    // S18 är P 26-undertypen VH, inte energidelning.
    expect(policy('Z13', 'outbound', '2027-04-01', evidence(), 'S18')()).toMatchObject({ subtype: 'VH', transactionReasonCode: 'S18' })
    expect(policy('Z13', 'outbound', '2027-04-01', evidence(), 'S20')).toThrow()
    expect(policy('Z13', 'outbound', '2027-04-01', null, 'V')()).toMatchObject({ subtype: 'V' })
    expect(policy('Z13', 'outbound', '2027-03-31', null, 'V')()).toMatchObject({ subtype: 'V' })
  })

  it('omkörning ger samma frysta beslut och ändrar inte beviset', () => {
    const activation = evidence()
    const first = policy('Z14', 'inbound', '2027-04-02', activation)()
    const second = policy('Z14', 'inbound', '2027-04-02', activation)()
    expect(second).toEqual(first)
    expect(Object.isFrozen(first)).toBe(true)
    expect(activation).toEqual(evidence())
  })
})
