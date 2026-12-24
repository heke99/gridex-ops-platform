import { validProdatGridArea } from '@/lib/ediel/prodat/legalReceiver'
import { faltkrav } from '@/lib/ediel/rulebook/faltkrav'
import type { reviewApplication } from '@/lib/ediel/rulebook/applicationReview'
import { REPORTING_PURPOSES } from '@/lib/ediel/prodat/prodatReportingPermissionContext'
import { validProdatDateValue } from '@/lib/ediel/prodat/prodatDateFields'
import { instant } from '@/lib/ediel/rules/tid'
import { stockholmDateForInstant, strictIsoDate } from '@/lib/time/stockholm'
import { energySharingStartWindow } from './startWindow'

type Scope = Parameters<typeof reviewApplication>[0]
type Profile = 'Z13V' | 'Z13S' | 'Z13VH' | 'Z14V' | 'Z14S' | 'Z14VH' | 'Z14N' | 'Z15V' | 'Z15S' | 'Z18V' | 'Z18S'
export type SharingTransaction = { profile: Profile, at: string, fields: Partial<Record<number | 'Anläggning' | 'Elanvändare' | 'Fakturamottagare', string>> }

// Independent server evidence for one normalized transaction. Never populate from the proposed fields.
export type SharingProof = {
  scope: Scope, direction: 'E17' | 'E18' | 'E19', source: string, at: string, profile: Profile, edition: 'P26' | 'P27', role: string,
  purpose: 'energy_sharing' | 'history', quarter: boolean, partyAndMandateVerified: boolean,
  communicationVerified: boolean, permissionBasisVerified: boolean, agreement: string, grid: string,
  permission: string, customerPurpose: string | null, requested: string, fixedEnd: string | null,
  relationStart: string, decisionTime: string, original: 'Z13V' | 'Z13S' | 'Z13VH',
  termination?: { reason: string, time: string, status: 'A74' | 'A75' },
  previousAllowed?: boolean, denial?: 'active_no' | 'section_11_3_6' | 'verified_21_days_without_approval',
  schedule?: { frequency: string, product: string },
  customerKind?: 'individual' | 'legal_entity',
  history?: { method: string, period: string },
  /** Verified network contract start for Z13S. Null means missing, absent on legacy evidence. */
  networkStart?: string | null,
}

const present = (value: unknown, limit = Infinity): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= limit
// Check decoded identifiers before any serializer can strip control characters.
export const validSharingIdentifier = (value: unknown, limit = 35): value is string =>
  present(value, limit) && !/[\u0000-\u001f\u007f-\u009f]/.test(value)
const party = (value: unknown): value is string =>
  validSharingIdentifier(value) && value === value.trim()
const date = (field: number, value: unknown): value is string =>
  present(value) && validProdatDateValue(String(field), value, '203')
const keys = ['tenant', 'principal', 'counterpart', 'point', 'reference', 'environment'] as const
const excluded = {
  request: [209, 260, 322, 324, 325, 326, 327, 508],
  approval: [261, 324, 327],
  denial: [209, 217, 260, 261, 302, 321, 323, 324, 325, 326, 327, 508, 513],
  end: [217, 261, 302, 321, 323, 508, 513],
}

// Advisory only. Neither DDQ registration nor a technical receipt can establish DGI entitlement.
export function reviewSharingProfile(scope: Scope, tx: SharingTransaction, proof: SharingProof | null) {
  const { profile, at, fields: f } = tx
  const request = profile.startsWith('Z13')
  const denial = profile === 'Z14N'
  const approval = !denial && profile.startsWith('Z14')
  const ownEnd = profile.startsWith('Z18')
  const forbidden = request ? excluded.request : denial ? excluded.denial : approval ? excluded.approval : excluded.end
  const extra = [...forbidden, ...(ownEnd ? [322] : [])].filter(key => Object.hasOwn(f, key)).map(String)
  const outbound = request || ownEnd
  const result = (reason: string, status: 'investigate' | 'continue_checks' | 'denied' = 'investigate') => ({
    reason, status, ignored: outbound ? [] : extra, grantAccess: false, canSend: false, externalCode: null,
    monitorEnd: ownEnd && status === 'continue_checks',
  })
  if (!proof || proof.at !== at || proof.profile !== profile || !present(proof.source)
    || !keys.every(key => present(scope[key]) && scope[key] === proof.scope?.[key])
    || !['test', 'production'].includes(scope.environment) || proof.role !== 'DGI'
    || proof.partyAndMandateVerified !== true || proof.communicationVerified !== true
    || proof.permissionBasisVerified !== true || !validSharingIdentifier(f[226], 35) || f[226] !== scope.reference) return result('basis')

  if (!party(f[207]) || !party(f[208])
    || f[207] !== (outbound ? scope.principal : scope.counterpart)
    || f[208] !== (outbound ? scope.counterpart : scope.principal)) return result('parties')

  let day: string
  try { day = stockholmDateForInstant(instant(at).iso) } catch { return result('time') }
  const old = proof.edition === 'P26'
  const history = profile.endsWith('VH')
  const prior = old && !outbound && day >= '2027-04-01' && day <= '2027-04-14' && proof.previousAllowed === true
  if (day < '2027-01-01' || (!prior && proof.edition !== (day < '2027-04-01' ? 'P26' : 'P27'))) return result('edition')
  const suffix = history ? 'VH' : old ? 'V' : 'S'
  if (history ? (!request && !approval) || proof.purpose !== 'history'
    : proof.purpose !== 'energy_sharing' || proof.quarter !== true) return result('purpose')
  if ((!denial && profile !== profile.slice(0, 3) + suffix)
    || !['Z13', 'Z14', 'Z15', 'Z18'].includes(profile.slice(0, 3))
    || f[223] !== (denial ? 'Z96' : history ? 'S18' : old ? 'S17' : 'S19')
    || (!request && proof.original !== 'Z13' + suffix) || (outbound && extra.length)) return result('profile')
  // A supplied, even blank, X field is never valid on an outgoing S profile.
  // An unknown register key also yields '-' and is held for investigation.
  if ((profile === 'Z13S' || profile === 'Z18S')
    && Object.keys(f).some(key => {
      // Internal register aliases are never extra normalized message groups.
      if (!/^[0-9]{3}$/.test(key) && !['Anläggning', 'Elanvändare', 'Fakturamottagare'].includes(key)) return true
      const usage = faltkrav('PRODAT', profile.slice(0, 3), key, { at: day, variant: profile })
      return usage === '-' || usage === 'X'
    })) {
    return result('profile')
  }
  if (request || approval) {
    // P26 and P27 SG14 require F222 and F506 on Z13 and positive Z14,
    // including history. Quarter-hour measurement does not set the reporting frequency.
    const schedule = proof.schedule
    if (!schedule || !['D', 'W', 'M', 'Q', 'Y'].includes(schedule.frequency)
      || f[222] !== schedule.frequency || schedule.product !== '8716867000030'
      || f[506] !== schedule.product) return result('request')
  }
  // V.D18 applies to every request, including history. Under V.D19 an
  // approval may omit F323 only if the original omission was legitimate.
  if (request || (approval && proof.customerPurpose === null)) {
    if (proof.customerKind !== 'legal_entity'
      && (proof.customerKind !== 'individual' || proof.customerPurpose === null)) return result('purpose')
  }
  if (denial) {
    const confirmed = f[322] === 'A13' && (proof.denial === 'active_no' || proof.denial === 'section_11_3_6')
      || f[322] === 'A76' && proof.denial === 'verified_21_days_without_approval'
    return result('D43.3', confirmed ? 'denied' : 'investigate')
  }
  if (!request && (f[209] !== scope.point || !validSharingIdentifier(f[209], 25) || !validProdatGridArea(f[260])
    || f[260] !== proof.grid || !validSharingIdentifier(f[325], 35) || f[325] !== proof.permission)) return result('relation')
  if (!request && !approval) {
    const end = proof.termination
    // P27 Z18S excludes the grid operator's E37 by inference. Hold internally, no external rejection.
    const reasons = profile === 'Z18S' ? ['B77', 'B78', 'B79', 'B80'] : ['B77', 'B78', 'B79', 'B80', 'E37']
    if (!end || !reasons.includes(end.reason) || !present(f[324], 3) || f[324] !== end.reason || !date(327, f[327]) || f[327] !== end.time
      || !date(302, proof.relationStart) || f[327] < proof.relationStart
      || (!ownEnd && (!['A74', 'A75'].includes(end.status) || f[322] !== end.status))
      || (Object.hasOwn(f, 326) && (!date(326, f[326]) || f[326] !== proof.decisionTime))) return result('termination')
    return result(ownEnd ? 'D43.5' : 'D43.4', 'continue_checks')
  }

  if (!['E17', 'E18', 'E19'].includes(proof.direction) || f[513] !== proof.direction) return result('direction')
  if (history && (!present(proof.history?.method, 3) || !present(proof.history?.period))) return result('history')
  if (f[217] !== (history ? proof.history?.method : 'Z04') || !date(302, f[302]) || f[302] !== proof.requested
    || (proof.customerPurpose === null ? Object.hasOwn(f, 323)
      : f[323] !== proof.customerPurpose || !REPORTING_PURPOSES.some(code => code === f[323]))) return result('request')
  if (proof.fixedEnd === null ? history || Object.hasOwn(f, 321)
    : !date(321, f[321]) || f[321] !== proof.fixedEnd || f[321] <= f[302]) return result('interval')
  if (request) {
    if (!validSharingIdentifier(f[261], 35) || f[261] !== proof.agreement) return result('agreement')
    if (profile === 'Z13S' && Object.hasOwn(proof, 'networkStart')) {
      // SV.10. F302 is already in market time. Compare its calendar date with the Swedish day.
      const start = f[302].slice(0, 4) + '-' + f[302].slice(4, 6) + '-' + f[302].slice(6, 8)
      let networkStart: string
      try { networkStart = strictIsoDate(proof.networkStart) } catch { return result('network_start') }
      const window = energySharingStartWindow({ start, networkStart, day })
      if (window.result === 'outside') return result('energy_sharing_start_outside_window')
      // Preparation may persist a future request. The database rechecks the date at reservation.
      return { ...result('D43.1', 'continue_checks'), sendDay: window.sendDay }
    }
    // Preserve the review of older evidence. It never grants permission to send.
    if (!history && f[302].slice(0, 8) < day.replaceAll('-', '')) return { ...result('Sak.S07'), deadline: null }
  } else if (f[322] !== 'A74' || !date(326, f[326]) || f[326] !== proof.decisionTime
    || f[508] !== (history ? proof.history?.period : '15:806')) return result('approval')
  return result(history ? 'D43.6' : request ? 'D43.1' : 'D43.2', 'continue_checks')
}
