import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import { observation, present, validScope, type Observation, type ReviewScope } from './deadlineEvidence'

// Evidence carries source dates. Never infer an eSett day from a Stockholm instant.
type Evidence = ReviewScope & { date: string, reference: string }
type Relationship = { reId: string, mga: string }
type Registration = Evidence & Relationship & { role: string, recipient: string }
type Retailer = Evidence & { source: string, reId: string, validFrom: string, complete: boolean }
type Receipt = Evidence & { recipient: string }
type Report = {
  rule: 'EU01'
  authority: Evidence & { role: string, country: string, subject: string }
  entso?: Receipt
  dso?: Receipt
  commission?: Receipt
}
export type RegistrationCase =
  | { rule: 'N01', info: Receipt & { role: string, complete: boolean } }
  | (Relationship & { rule: 'N02', re: Retailer, registered: Registration })
  | (Relationship & {
    rule: 'N03'
    re: Retailer
    planned: Evidence & Relationship & { role: string }
    checked: Evidence & Relationship & { source: string, state: 'absent' | 'registered' }
    registered?: Registration
  })
  | Report

function dateOf(scope: ReviewScope, proof: Evidence): string {
  if (!validScope(scope) || !validScope(proof) || proof.companyId !== scope.companyId ||
    proof.environment !== scope.environment || proof.caseId !== scope.caseId ||
    proof.legalPartyId !== scope.legalPartyId || proof.objectId !== scope.objectId ||
    !present(proof.reference) || !present(proof.date)) throw new Error('Obundet datumunderlag.')
  return strictIsoDate(proof.date)
}

function matches(target: Relationship, proof: Relationship): boolean {
  return present(target.mga) && present(target.reId) && target.reId === proof.reId && target.mga === proof.mga
}

function registrationDate(scope: ReviewScope, target: Relationship, proof: Registration): string {
  const date = dateOf(scope, proof)
  if (!matches(target, proof) || proof.role !== 'BRP' || proof.recipient !== 'eSett') {
    throw new Error('BRP-registreringen avser inte styrkt relation och mottagare.')
  }
  return date
}

// EU24 art. 9.4 and F 10:40. Retrospective observation only, never a dispatch timer.
function reviewReport(scope: ReviewScope, input: Report): Observation {
  const { authority, entso, dso, commission, rule } = input
  const checked = dateOf(scope, authority)
  if (!present(authority.role) || !present(authority.country) || !present(authority.subject)) {
    return observation(rule, 'held', 'Ansvarig eller omfattning saknas.')
  }
  if (authority.country !== 'SE' || authority.subject !== 'national-report' ||
    authority.role === 'DDQ' || authority.role === 'DGI' || checked < '2027-01-01') {
    return observation(rule, 'outside', 'Utanför Ei:s svenska rapportuppgift enligt F 10:40. Ingen bytesfrist.')
  }
  if (authority.role !== 'Ei' || entso?.recipient !== 'ENTSO-E' || dso?.recipient !== 'EU DSO' ||
    commission?.recipient !== 'Commission') {
    return observation(rule, 'held', 'Styrk Ei, rapporter till Entso för el och EU DSO-enheten samt information till kommissionen.')
  }
  const dates = [entso, dso, commission].map(receipt => dateOf(scope, receipt))
  if (dates.some(date => date > checked || date < '2027-01-01')) {
    return observation(rule, 'held', 'Kontrollera rapportens datum mot prövningsdag och svensk övergång.')
  }
  const deadline = '2027-07-01'
  return dates.some(date => date > deadline)
    ? observation(rule, 'late', 'Rapportunderlaget visar en åtgärd efter sista dag.', deadline)
    : observation(rule, 'observed', 'Rapportering och information har belagts senast sista dagen.', deadline)
}

// NBS §3.5.9 table 6. These nominal boundaries do not activate any party or relationship.
export function reviewRegistration(scope: ReviewScope, input: RegistrationCase): Observation {
  try {
    const { rule } = input
    if (rule === 'EU01') return reviewReport(scope, input)
    if (rule === 'N01') {
      const received = dateOf(scope, input.info)
      if (input.info.role !== 'RE' || input.info.recipient !== 'eSett' || input.info.complete !== true) {
        return observation(rule, 'held', 'Fullständiga uppgifter från RE till eSett har inte styrkts.')
      }
      return observation(rule, 'watch', 'Tidigaste möjliga giltighet för RE. Verifiera registreringen separat.',
        strictIsoDate(addCalendarDays(received, 14)))
    }
    const { re } = input
    const recorded = dateOf(scope, re)
    const validFrom = strictIsoDate(re.validFrom)
    if (validFrom !== re.validFrom || re.source !== 'eSett' || re.complete !== true ||
      re.reId !== input.reId || validFrom < recorded) {
      return observation(rule, 'held', 'Kontrollera RE, fullständigt underlag och registrerad giltighet hos eSett.')
    }
    if (rule === 'N02') {
      const registered = registrationDate(scope, input, input.registered)
      if (registered < recorded) return observation(rule, 'held', 'BRP:s registrering föregår registreringen av RE.')
      const earliest = strictIsoDate(addCalendarDays(registered, 5))
      return observation(rule, 'watch', 'Tidigaste möjliga relationsstart. Kontrollera faktisk giltighet separat.',
        earliest > validFrom ? earliest : validFrom)
    }
    const { checked, planned, registered } = input
    const asOf = dateOf(scope, checked)
    const start = dateOf(scope, planned)
    if (rule !== 'N03' || !matches(input, checked) || !matches(input, planned) || checked.source !== 'eSett' ||
      planned.role !== 'BRP' || validFrom > asOf || validFrom > start) {
      return observation(rule, 'held', 'Styrk giltig RE, BRP, område och planerad driftstart.')
    }
    const deadline = strictIsoDate(addCalendarDays(start, -5))
    if (checked.state === 'absent' && registered === undefined) {
      return asOf > deadline
        ? observation(rule, 'late', 'Registrering saknas efter sista dagen.', deadline)
        : observation(rule, 'watch', 'Registrera relationen senast fem dagar före driftstart.', deadline)
    }
    if (checked.state !== 'registered' || !registered) return observation(rule, 'held', 'Oklart registreringsläge.')
    const actual = registrationDate(scope, input, registered)
    if (actual > asOf || actual < validFrom) return observation(rule, 'held', 'Motstridiga registreringsdatum.')
    return actual > deadline
      ? observation(rule, 'late', 'BRP registrerade efter sista dagen.', deadline)
      : observation(rule, 'observed', 'Registrering belagd minst fem dagar före planerad driftstart.', deadline)
  } catch {
    return observation(input?.rule ?? '', 'held', 'Datum eller koppling till ärende, part och underlag kan inte styrkas.')
  }
}
