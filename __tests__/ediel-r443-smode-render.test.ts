// r443: J10, D43.1, D43.5 (R44.3 rad 128, 145, 149)
// Z13S och Z18S renderas av den befintliga PRODAT-renderaren (renderProdat) ur S-lägets lagrade
// fält. Varje fält som skrivs har registrets krav R/D/O för varianten (faltkrav, P 27.A), varje
// R-fält finns, och tråden läst med den befintliga parsern ger tillbaka exakt de lagrade värdena.
// S19 finns bara från 2027-04-01 00:00 svensk tid och bara med bolagets eget aktiveringsbevis.
// Z13S F321/F323 avgörs som för Z13V bara mot objektets oberoende rapporteringsunderlag.
import { describe, expect, it } from 'vitest'
import { renderSModeProdat, type SModeRenderInput } from '@/lib/ediel/energySharing/sModeRender'
import { sModeLineFields } from '@/lib/ediel/energySharing/sModeInbound'
import { parseProdatMessage } from '@/lib/ediel/prodat/parser'
import { faltkrav } from '@/lib/ediel/rulebook/faltkrav'
import { copyReportingExpected, type ExpectedContext } from '@/lib/ediel/prodat/prodatReportingPermissionContext'
import { resolveSwedishProdatCustomerIdentity } from '@/lib/ediel/prodat/customerIdentity'
import type { EdielCapabilityActivation } from '@/lib/ediel/core/futureCapabilityPolicy'

const A = '00000000-0000-4000-8000-0000000000a1'
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const BEFORE = new Date('2027-03-31T21:59:59Z') // 2027-03-31 23:59:59 svensk tid
const MIDNIGHT = new Date('2027-03-31T22:00:00Z') // 2027-04-01 00:00 svensk tid
const AFTER = new Date('2027-04-02T08:00:00Z')
const LATE = new Date('2027-10-31T02:30:00Z') // efter övergången till normaltid

const activation = (environment: 'test' | 'production' = 'test', over: Record<string, unknown> = {}): EdielCapabilityActivation => ({
  dgiRoleVerified: true, companyId: A, environment,
  evidence: { activationId: 'act-a', companyId: A, environment, role: 'DGI', purpose: 'energy_sharing', quarterMeteringVerified: true,
    testedFamilies: ['PRODAT', 'APERAK'], testedMessages: ['Z13', 'Z14', 'Z15', 'Z18'], testedAssociationCode: 'E2SE7A',
    effectiveFrom: '2027-04-01', revoked: false, ...over },
})
const customer = { ...resolveSwedishProdatCustomerIdentity({ org_number: '5560360793' }), name: 'Syntetisk Kund AB', country: 'SE' } as SModeRenderInput['customer']
const route = { senderEdielId: '21660', receiverEdielId: '54321' }
const Z13S = { 207: '21660', 208: '54321', 217: 'Z04', 222: 'D', 223: 'S19', 226: 'OWN-Z13S-LI', 261: 'SOURCE-AGREEMENT',
  302: '202705010000', 321: '202709010000', 323: 'B72', 506: '8716867000030', 513: 'E19' } as Record<string, string>
const Z18S = { 207: '21660', 208: '54321', 209: '735999999999999001', 223: 'S19', 226: 'OWN-Z18S-LI', 260: 'TES',
  324: 'B77', 325: 'PERMISSION-1', 327: '202706010000' } as Record<string, string>

/** Objektets oberoende underlag (samma form som Z13V:s tjänsteunderlag), här för S19. */
function reporting(fields: Record<string, string>, over: { anj?: string, end?: string } = {}): ExpectedContext {
  const ref = (kind: string) => ({ kind, key: uid(3), revision: uid(7), requestKey: uid(3) })
  const party = { id: customer.id, qualifier: customer.qualifier, agency: '260' }, requester = { id: fields['207'], qualifier: '160', agency: 'SVK' }
  return copyReportingExpected({
    source: { kind: 'service_permission', companyId: A, assignmentId: uid(2), assignmentVersion: 1, scopeBasisVersion: 1, permissionId: uid(3),
      evidenceId: uid(7), evidenceVersion: 'DECLARED-FIXTURE', evidenceSha256: 'a'.repeat(64), actorId: uid(11), intentId: uid(8), environment: 'test', code: 'Z13',
      route: { routeProfileId: uid(9), communicationRouteId: uid(10), legalSender: requester, legalRecipient: { id: fields['208'], qualifier: '160', agency: 'SVK' },
        senderId: route.senderEdielId, receiverId: route.receiverEdielId, senderQualifier: 'ZZ', receiverQualifier: 'ZZ', senderSubaddress: null, receiverSubaddress: null,
        applicationReference: '23-DGI-PRODAT', transportType: 'smtp', mailbox: null, receiverEmail: 'dso@example.invalid' } },
    objects: [{ objectKey: uid(3), requestKey: uid(3), selector: null, process: ref('process'), authorization: ref('authorization'),
      li: fields['226'], anj: over.anj ?? fields['261'], customer: party, legalRequester: requester, expectedReason: 'S19', code: 'Z13', installation: null, requestAssociation: null,
      term: { kind: 'bounded', endMinute: over.end ?? fields['321'], declaration: ref('declaration') },
      classification: { kind: 'nonprivate', record: ref('classification') },
      purpose: { kind: 'assessed', code: fields['323'], assessment: ref('assessment'), customer: party, legalActor: requester } }],
    evaluationUtcMs: Date.parse('2027-04-02T08:00:00Z'),
  })
}
const render = (code: 'Z13' | 'Z18', generatedAt: Date, over: Partial<SModeRenderInput> = {}) => renderSModeProdat({
  code, fields: code === 'Z13' ? Z13S : Z18S, customer, route, documentReference: 'OWN-DOC', interchangeReference: 'OWN-UNB', messageReference: '1',
  environment: 'test', generatedAt, activation: activation(), ...(code === 'Z13' ? { reporting: reporting(Z13S) } : {}), ...over,
})
const day = (at: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(at)
const REGISTER_FIELDS = ['207', '208', '209', '217', '222', '223', '226', '260', '261', '302', '321', '322', '323', '324', '325', '326', '327', '506', '508', '513']

describe('S-läge: Z13S och Z18S i den befintliga PRODAT-renderaren', { timeout: 30_000 }, () => {
  it.each([['Z13', Z13S], ['Z18', Z18S]] as const)('%sS: registrets fält, tillbaka exakt via parsern, från 00:00 den 1 april och efter normaltid', (code, fields) => {
    for (const at of [MIDNIGHT, AFTER, LATE]) {
      const out = render(code, at)
      expect(out.segments).toEqual(expect.arrayContaining([`BGM+${code}+OWN-DOC+9+AB`, 'CCI++Z13', 'CAV+S19']))
      expect(out.raw).toContain(`PRODAT:D:97A:UN:${out.version}`)
      expect(out.raw).toContain(`+${new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", year: "2-digit", month: "2-digit", day: "2-digit" }).format(at).replaceAll("-", "")}:`)
      const parsed = parseProdatMessage(out.raw)
      expect(parsed.lineItems).toHaveLength(1)
      const wire = sModeLineFields(parsed, parsed.lineItems[0])
      expect(wire).toEqual(fields)
      const variant = `${code}S`, at27 = day(at)
      for (const field of Object.keys(wire)) expect(['R', 'D', 'O'], `${variant}:${field}`).toContain(faltkrav('PRODAT', code, field, { at: at27, variant }))
      for (const field of REGISTER_FIELDS.filter(f => faltkrav('PRODAT', code, f, { at: at27, variant }) === 'R')) expect(wire, `${variant}:${field}`).toHaveProperty(field)
      // Elanvändaren (R) och avtalsreferensen följer med på tråden.
      expect(out.segments).toEqual(expect.arrayContaining([expect.stringMatching(/^NAD\+UD\+5560360793:SE1:260\+\+Syntetisk Kund AB/)]))
    }
  })

  it('stängt 2027-03-31 23:59:59 svensk tid och utan bolagets eget bevis', () => {
    for (const code of ['Z13', 'Z18'] as const) {
      expect(() => render(code, BEFORE)).toThrow()
      for (const held of [null, activation('test', { companyId: uid(99) }), activation('test', { revoked: true }), activation('test', { effectiveFrom: '2027-04-03' }), activation('test', { testedAssociationCode: 'E2SE6A' })]) {
        expect(() => render(code, AFTER, { activation: held as EdielCapabilityActivation }), `${code}`).toThrow(/activation|evidence|held/)
      }
    }
  })

  it('Z13S F321/F323 avgörs bara mot oberoende underlag: saknas eller avviker det stoppas renderingen', () => {
    expect(() => render('Z13', AFTER, { reporting: null })).toThrow(/ediel_smode_render_blocked:.*PRODAT_REPORTING_UNDETERMINED/)
    expect(() => render('Z13', AFTER, { reporting: reporting(Z13S, { anj: 'OTHER-AGREEMENT' }) })).toThrow(/PRODAT_REPORTING_UNDETERMINED/)
    expect(() => render('Z13', AFTER, { reporting: reporting(Z13S, { end: '202710010000' }) })).toThrow(/PRODAT_REPORTING_VALUE_MISMATCH/)
    const out = render('Z13', AFTER)
    expect(out.segments).toEqual(expect.arrayContaining(['DTM+91:202709010000:203', 'CCI++Z24', 'CAV+B72']))
  })

  it('fält utanför varianten, saknade R-fält och annan orsak än S19 avvisas före renderingen', () => {
    expect(() => render('Z13', AFTER, { fields: { ...Z13S, 209: '735999999999999001' } })).toThrow('ediel_smode_render_field_not_allowed:209')
    expect(() => render('Z18', AFTER, { fields: { ...Z18S, 302: '202705010000' } })).toThrow('ediel_smode_render_field_not_allowed:302')
    const noDirection = Object.fromEntries(Object.entries(Z13S).filter(([key]) => key !== '513'))
    expect(() => render('Z13', AFTER, { fields: noDirection })).toThrow('ediel_smode_render_field_missing:513')
    expect(() => render('Z13', AFTER, { fields: { ...Z13S, 223: 'S17' } })).toThrow('ediel_smode_render_reason_not_s19')
    expect(() => render('Z18', AFTER, { reporting: reporting(Z13S) })).toThrow('ediel_smode_render_reporting_not_allowed')
  })
})
