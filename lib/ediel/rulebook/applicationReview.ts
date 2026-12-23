import { instant } from '@/lib/ediel/rules/tid'
import { addEdielAckDeadline } from '@/lib/ediel/ackDeadline'
import { preserveFraction } from '@/lib/ediel/sla/ackFollowUp'
import { wireEdielCapability } from '@/lib/ediel/core/futureCapabilityPolicy'
import { energySharingStartWindow } from '@/lib/ediel/energySharing/startWindow'
import { isProdatCalendarDate } from '@/lib/ediel/prodat/render/dates'
import { validProdatDateValue } from '@/lib/ediel/prodat/prodatDateFields'

type Scope = {
  tenant: string
  principal: string
  counterpart: string
  point: string
  reference: string
  environment: 'test' | 'production'
}
type Proof = { scope: Scope, source: string, verified: boolean, basis: string }
type DateProof = Proof & { value: string }
export type ApplicationCase =
  | { kind: 'Z13S', k02: string, day: string, f302: string, subtype: string, edition: string,
      role: string, quarter: boolean, purpose: string, verification: string, networkStart?: string | null }
  | { kind: 'Z14V', k02: string, f302: string, requested: DateProof | null, networkStart: DateProof | null }
  | { kind: 'producer', operation: 'start' | 'end', mandate: Proof | null, dgi?: Proof }
  | { kind: 'switch', k02: string, dates: readonly string[], guidePassed: boolean }

const present = (v: string) => typeof v === 'string' && v.trim().length > 0
const minute = (v: string) => present(v) && validProdatDateValue('302', v, '203')
const keys = ['tenant', 'principal', 'counterpart', 'point', 'reference', 'environment'] as const

function originalDeadline(c: ApplicationCase) {
  if (c.kind === 'producer' || (c.kind === 'switch' && c.guidePassed !== true)) return null
  try {
    const due = preserveFraction(addEdielAckDeadline(new Date(instant(c.k02).epochMs)), c.k02)
    return { rule: c.kind === 'switch' ? 'KQ9' : 'KQ7', due }
  } catch {
    return null
  }
}

// Internal review of already authenticated case records. No permission, ERC or transport decision.
export function reviewApplication(scope: Scope, c: ApplicationCase) {
  const valid = keys.every(key => present(scope[key])) && ['test', 'production'].includes(scope.environment)
  const bound = (proof: Proof | null | undefined, basis: string) => proof?.basis === basis && proof.verified === true && present(proof.source)
    && keys.every(key => proof.scope?.[key] === scope[key])
  const deadline = originalDeadline(c)
  const result = (rule: string, question: string, ok: boolean) => ({
    rule, question, deadline, route: null, externalCode: null,
    status: valid && ok && (deadline || c.kind === 'producer') ? 'continue_checks' as const : 'investigate' as const,
  })

  switch (c.kind) {
    case 'Z13S': {
      const day = c.day.replaceAll('-', '')
      const eligible = /^\d{4}-\d{2}-\d{2}$/.test(c.day) && isProdatCalendarDate(day)
        && c.role === 'DGI' && c.quarter === true
        && c.purpose === 'energy_sharing' && present(c.verification) && minute(c.f302)
        // D26: till och med den 31 mars 2027 S17 i P26, därefter S19 i P27.
        && (c.subtype === 'S19' ? c.edition === 'P27' && wireEdielCapability({ messageCode: 'Z13', subtypeOrReasonCode: 'S19', referenceDate: c.day }) === c.purpose
          : c.subtype === 'S17' && c.edition === 'P26' && wireEdielCapability({ messageCode: 'Z13', subtypeOrReasonCode: 'S19', referenceDate: c.day }) === null)
      // SV.10: bara en start utanför fönstret är en fråga.
      const f302 = c.f302.slice(0, 8)
      const earlier = eligible && energySharingStartWindow({ start: `${f302.slice(0, 4)}-${f302.slice(4, 6)}-${f302.slice(6)}`, day: c.day, networkStart: c.networkStart ?? null }).result === 'outside'
      return { ...result('Sak.S07', eligible ? 'earlier_start' : 'sharing_basis', eligible && !earlier),
        f302: c.f302, subtype: c.subtype, verification: c.verification }
    }
    case 'Z14V': {
      const request = c.requested
      const explained = !!request && bound(request, 'Z13V') && minute(request.value) && minute(c.f302)
        && (request.value === c.f302 || (request.value < c.f302
          && bound(c.networkStart, 'network_contract') && c.networkStart?.value === c.f302))
      return { ...result('T.05', 'network_start', explained), separate: 'F321', f302: c.f302 }
    }
    case 'producer':
      return { ...result('B.Q20', 'producer_process', bound(c.mandate, 'producer_mandate') && bound(c.dgi, 'dgi_registration')
          && c.dgi?.source.trim() !== c.mandate?.source.trim() && ['start', 'end'].includes(c.operation)),
        watch: c.operation, standaloneChecks: ['legal_person', 'mandate', 'injection_point', 'direction', 'recipient', 'format'] }
    case 'switch':
      return { ...result('T.08', 'switch_date', c.dates.length === 1 && minute(c.dates[0])),
        dates: [...c.dates], owner: 'metering' }
  }
}
