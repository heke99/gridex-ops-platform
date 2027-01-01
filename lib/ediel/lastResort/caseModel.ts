// Sistahandsleverans: det sparade ärendet runt beslutsfunktionen i
// lib/ediel/rulebook/lastResort.ts (R44.3 B05, J06–J08, PROV.A25, G19, R11, R23, R24).
// Modulen är ren: den översätter bolagets uppgifter till beslutsfunktionens underlag,
// avgör vilken handläggning utfallet kräver och vilka uppgifter som ska finnas.
// Databasen (20261223100000) prövar bindningen till punkt, område och publicering igen.
//
// Källa: elmarknadslagen (2026:1281) 11 kap. 26–32 §§ och 12 kap. 4–6 §§.
import { reviewLastResort, reviewLastResortQuantity, type LastResortCase } from '@/lib/ediel/rulebook/lastResort'
import { addCalendarDays, stockholmDateForInstant, strictIsoDate } from '@/lib/time/stockholm'

/** Regelutgåvan som sparas med varje prövning. Hashen låser beslutsfunktionens källkod (provas i test). */
export const LAST_RESORT_RULE_EDITION = {
  id: 'SISTAHANDSLEVERANS-2027-07-01',
  version: 1,
  validFrom: '2027-07-01',
  source: 'SFS 2026:1281 11 kap. 26–32 §§ och 12 kap. 4–6 §§',
  decisionSha256: '460b682a80a91157f9bf8240b20847556ca206a448a9ad132cb2d069c4b396c3',
} as const

export const LAST_RESORT_READ_PERMISSIONS = ['switching.read', 'metering.read', 'customers.read']
export const LAST_RESORT_WRITE_PERMISSIONS = [...LAST_RESORT_READ_PERMISSIONS, 'switching.write', 'metering.write']

/** Representation av "gäller tills vidare" när källan uttryckligen anger det. */
const OPEN_ENDED = '9999-12-31'

export type LastResortKind = 'request' | 'takeover'
export type LastResortDirection = 'withdrawal' | 'injection'
export type LastResortEffect = 'none' | 'urgent' | 'deliver_on_request' | 'no_duty' | 'other_supplier' | 'takeover'

export type AreaSource = {
  id: string
  environment: string
  kind: 'area_link' | 'publication'
  areaCode: string
  areaVersion: string
  gridOwnerId: string
  gridOwnerName: string | null
  validFrom: string
  validUntil: string | null
  sourceReference: string
  publisher: string
  publishedOn: string | null
  retrievedOn: string | null
  meteringPointId: string | null
  gridAreaCode: string | null
  supplierName: string | null
  supplierOrgNumber: string | null
  supplierEdielId: string | null
  reviewed: boolean
}

export type MarketedOffer = {
  id: string
  seriesId: string
  version: number
  name: string
  contractType: string
  noticeMonths: number | null
  noticeDays?: number | null
  fixedWeightPercent: number | string | null
  validFrom: string | null
  validTo: string | null
  publishedAt: string
  closedAt: string | null
  archivedAt: string | null
}

export type LastResortContext = {
  company: {
    id: string; name: string; orgNumber: string | null; environment: string | null
    productionEdielId: string | null; testEdielId: string | null
  }
  point: {
    id: string; customerId: string | null; siteId: string | null; reference: string | null
    direction: LastResortDirection | null; gridAreaCode: string | null; gridOwnerId: string | null
  }
  links: AreaSource[]
  publications: AreaSource[]
  offers: MarketedOffer[]
}

export type LastResortSteps = {
  takeover?: { confirmedOn: string; reference: string; brpReference?: string }
  information?: {
    informedOn: string; channel: string; reference: string
    termsOfferId?: string; noticeDays?: number; priceFixedForPeriod?: boolean; contractBy?: string
  }
  contractFollowUp?: { followedUpOn: string; result: ContractFollowUpResult; reference: string }
}

export type LastResortReview = {
  reviewedOn: string
  edition: typeof LAST_RESORT_RULE_EDITION
  decision: ReturnType<typeof reviewLastResort>
  effect: LastResortEffect
  reasons: LastResortReason[]
  linkSourceId: string | null
  publicationSourceId: string | null
}

export type LastResortState = {
  kind: LastResortKind
  section: 26 | 27 | null
  day: string
  environment: 'test' | 'production'
  direction: LastResortDirection
  gridAreaCode: string | null
  basis: { source: string; reference: string }
  dateDecision?: string
  noticeStartDay?: string | null
  forecast: { kwh: string; source: string; reference: string } | null
  gridAgreementReference?: string | null
  creditCondition?: 'none' | 'security' | 'advance'
  compensationReference: string | null
  notifyingGridOwnerId: string | null
  choice: { offerId: string; selectedOn: string; reference: string; offeredIds?: string[] } | null
  responsibleUserId: string
  dueOn: string
  steps: LastResortSteps
  close: { outcome: LastResortOutcome; note: string; contractId: string | null } | null
  review: LastResortReview
}
export type LastResortStateInput = Omit<LastResortState, 'review'>

export const CONTRACT_FOLLOW_UP_RESULTS = {
  own_contract: 'Användaren har tecknat ett nytt avtal med oss',
  other_supplier: 'Användaren har tecknat avtal med en annan elleverantör',
  remains_on_terms: 'Inget nytt avtal. Användaren betalar enligt villkoren vid övertagandet (11 kap. 31 §)',
} as const
export type ContractFollowUpResult = keyof typeof CONTRACT_FOLLOW_UP_RESULTS

export const LAST_RESORT_OUTCOMES = {
  contract_started: 'Leveransavtal ingånget enligt användarens val',
  declined_no_duty: 'Ingen leveransskyldighet enligt 12 kap. 4 §. Användaren är underrättad',
  referred_other_supplier: 'Användaren är hänvisad till den publicerade leverantören',
  takeover_completed: 'Övertagandet är genomfört och informationen är lämnad',
  withdrawn: 'Återtaget eller registrerat av misstag',
} as const
export type LastResortOutcome = keyof typeof LAST_RESORT_OUTCOMES

export const LAST_RESORT_EFFECT_LABELS: Record<LastResortEffect, string> = {
  none: 'Utanför reglernas giltighetstid. Ingen rättsverkan',
  urgent: 'Kräver skyndsam manuell prövning',
  deliver_on_request: 'Leverera på begäran när användaren har valt avtal',
  no_duty: 'Ingen skyldighet att leverera på begäran',
  other_supplier: 'En annan elleverantör är leveransskyldig',
  takeover: 'Övertagande med informationsskyldighet',
}

export const LAST_RESORT_REASONS = {
  before_effective_date: 'Reglerna om sistahandsleverans gäller från 1 juli 2027. Pröva tidigare regler för den här dagen.',
  grid_agreement_missing: 'Kontrollera nätavtalet för uttagspunkten och ange en referens.',
  request_role_inactive: 'Kontrollera bolagets roll för området på dagen för begäran och pröva ärendet igen.',
  grid_area_missing: 'Anläggningen saknar nätområde (F260). Komplettera anläggningen.',
  area_link_missing: 'Det finns ingen områdeskoppling för anläggningen som gällde händelsedagen.',
  area_link_ambiguous: 'Flera områdeskopplingar gäller händelsedagen. Återta den felaktiga.',
  area_link_unreviewed: 'Områdeskopplingen för händelsedagen är inte granskad.',
  grid_area_mismatch: 'Områdeskopplingens nätområde stämmer inte med anläggningens nätområde.',
  publication_missing: 'Det finns ingen publicerad sistahandsleverantör för området som gällde händelsedagen.',
  publication_ambiguous: 'Flera publiceringar gäller området händelsedagen. Återta den felaktiga.',
  publication_unreviewed: 'Publiceringen för händelsedagen är inte granskad.',
  publication_after_event: 'Publiceringen är gjord efter händelsedagen och styrker inte uppdraget den dagen.',
  operator_mismatch: 'Områdeskopplingen och publiceringen anger olika systemansvariga.',
  area_version_mismatch: 'Områdeskopplingen och publiceringen avser olika versioner av området.',
  notifier_mismatch: 'Anmälan kommer inte från den systemansvariga för området händelsedagen.',
  forecast_missing: 'Förväntad årsförbrukning saknas. Mängdvillkoret i 12 kap. 4 § kan inte bedömas.',
  compensation_missing: 'Underlag för betalningen saknas. Leverans på begäran sker mot betalning (12 kap. 4 §).',
  company_identity_missing: 'Bolagets organisationsnummer eller Ediel-id saknas. Det går inte att avgöra om bolaget är den publicerade leverantören.',
  company_identity_conflict: 'Publiceringens organisationsnummer och Ediel-id pekar inte på samma bolag.',
  role_inactive: 'Kontrollera att rollen är aktiv för nätområdet på anmälningsdagen. Begär aktivering vid behov och pröva ärendet igen.',
  takeover_names_other_supplier: 'Bolaget har fått anmälan, men en annan elleverantör är publicerad för området.',
  unclassified: 'Underlaget räcker inte för ett beslut.',
} as const
export type LastResortReason = keyof typeof LAST_RESORT_REASONS

/** Tio siffror. Ett sparat sekelprefix (16) hör inte till organisationsnumret. */
const organisationNumber = (value: string | null) => (value ?? '').replace(/\D/g, '').slice(-10)

/** Appen lagrar miljön som test/production, beslutsfunktionen som test/live. Allt annat är okänt. */
export function toRuleEnvironment(environment: string | null): 'test' | 'live' | null {
  if (environment === 'production') return 'live'
  return environment === 'test' ? 'test' : null
}

function covers(source: AreaSource, day: string) {
  return source.validFrom <= day && day < (source.validUntil ?? OPEN_ENDED)
}

/**
 * Nätområdet att pröva mot. Ärendets sparade nätområde gäller så länge det stämmer med en koppling
 * för händelsedagen, så att ett senare nätområdesbyte inte ändrar en gammal händelse. Annars gäller
 * anläggningens nuvarande uppgift, som kan ha rättats sedan ärendet registrerades.
 */
export function gridAreaForEvent(state: Pick<LastResortState, 'gridAreaCode' | 'environment' | 'day'>, context: LastResortContext) {
  const confirmed = context.links.some(link => link.environment === state.environment && covers(link, state.day) && link.gridAreaCode === state.gridAreaCode)
  return confirmed ? state.gridAreaCode : context.point.gridAreaCode
}

/** Dagarna då erbjudandet ingick i det marknadsförda utbudet. Den dag det stängdes räknas inte in. */
export function marketedPeriod(offer: MarketedOffer): { from: string; untilExclusive: string } {
  const published = stockholmDateForInstant(offer.publishedAt)
  const ends = [
    offer.validTo ? addCalendarDays(offer.validTo, 1) : null,
    offer.closedAt ? stockholmDateForInstant(offer.closedAt) : null,
    offer.archivedAt ? stockholmDateForInstant(offer.archivedAt) : null,
  ].filter((day): day is string => day !== null).sort()
  return {
    from: offer.validFrom && offer.validFrom > published ? offer.validFrom : published,
    untilExclusive: ends[0] ?? OPEN_ENDED,
  }
}

export function isMarketedOn(offer: MarketedOffer, day: string) {
  const period = marketedPeriod(offer)
  return period.from <= day && day < period.untilExclusive
}

function companyEdielId(context: LastResortContext, environment: string) {
  return environment === 'production' ? context.company.productionEdielId : context.company.testEdielId
}

/** Beslutsfunktionens underlag. Rader från en okänd miljö lämnas med, så att de stoppar beslutet. */
function decisionInput(caseId: string, state: LastResortStateInput, context: LastResortContext, reviewedOn: string): LastResortCase {
  const tenant = context.company.id
  const environment = toRuleEnvironment(state.environment) as 'test' | 'live'
  const evidence = (source: AreaSource) => ({
    tenant,
    environment: toRuleEnvironment(source.environment) as 'test' | 'live',
    from: source.validFrom,
    untilExclusive: source.validUntil ?? OPEN_ENDED,
    operator: source.gridOwnerId,
    area: source.areaCode,
    // Raden, inte fritexten, är bindningen till områdesversionen.
    reference: source.id,
    reviewed: source.reviewed,
  })
  const supplier = { tenant, environment, organisation: organisationNumber(context.company.orgNumber), ediel: companyEdielId(context, state.environment) ?? '' }
  const chosen = state.choice && context.offers.find(offer => offer.id === state.choice?.offerId)
  return {
    tenant,
    environment,
    eventId: caseId,
    day: state.day,
    reviewedOn,
    point: context.point.id,
    grid: state.gridAreaCode ?? '',
    party: context.point.customerId ?? '',
    proof: state.basis.reference,
    direction: state.direction,
    forecastKwh: state.forecast?.kwh ?? null,
    selection: state.choice ? {
      choice: {
        ...supplier, eventId: caseId, party: context.point.customerId ?? '', point: context.point.id,
        product: chosen?.seriesId ?? '', version: chosen ? String(chosen.version) : '', selectedOn: state.choice.selectedOn,
        reviewed: true, reference: state.choice.reference,
      },
      offers: context.offers.map(offer => ({
        ...supplier, ...marketedPeriod(offer), product: offer.seriesId, version: String(offer.version), reference: offer.id,
        reviewed: true, marketed: true,
      })),
    } : undefined,
    event: state.kind === 'request'
      ? { kind: 'request', compensationEvidence: state.compensationReference ?? '' }
      : { kind: 'takeover', section: state.section as 26 | 27, notifyingOperator: state.notifyingGridOwnerId ?? '' },
    links: context.links.map(source => ({ ...evidence(source), point: source.meteringPointId ?? '', grid: source.gridAreaCode ?? '' })),
    publications: context.publications.map(source => ({
      ...evidence(source), organisation: source.supplierOrgNumber ?? '', ediel: source.supplierEdielId ?? '', source: source.sourceReference,
      publishedOn: source.publishedOn ?? '', retrievedOn: source.retrievedOn ?? '',
    })),
  }
}

/** Förklarar varför beslutsfunktionen lämnade ärendet till manuell prövning. Avgör aldrig utfallet. */
function urgentReasons(state: LastResortStateInput, context: LastResortContext): LastResortReason[] {
  const reasons: LastResortReason[] = []
  const relevant = (sources: AreaSource[]) => sources.filter(s => s.environment === state.environment && covers(s, state.day))
  if (!state.gridAreaCode) reasons.push('grid_area_missing')
  if (state.kind === 'request' && !state.forecast) reasons.push('forecast_missing')
  if (state.kind === 'request' && !state.compensationReference) reasons.push('compensation_missing')
  const links = relevant(context.links)
  if (links.length !== 1) return [...reasons, links.length ? 'area_link_ambiguous' : 'area_link_missing']
  const [link] = links
  if (!link.reviewed) reasons.push('area_link_unreviewed')
  if (state.gridAreaCode && link.gridAreaCode !== state.gridAreaCode) reasons.push('grid_area_mismatch')
  if (state.kind === 'takeover' && state.notifyingGridOwnerId !== link.gridOwnerId) reasons.push('notifier_mismatch')
  const publications = relevant(context.publications).filter(p => p.areaCode === link.areaCode)
  if (publications.length !== 1) return [...reasons, publications.length ? 'publication_ambiguous' : 'publication_missing']
  const [publication] = publications
  if (!publication.reviewed) reasons.push('publication_unreviewed')
  if ((publication.publishedOn ?? '') > state.day) reasons.push('publication_after_event')
  if (publication.gridOwnerId !== link.gridOwnerId) reasons.push('operator_mismatch')
  return reasons.length ? reasons : ['unclassified']
}

function reviewIdentity(publication: AreaSource, context: LastResortContext, environment: string) {
  const organisation = organisationNumber(context.company.orgNumber)
  const ediel = companyEdielId(context, environment)
  if (!organisation || !ediel) return 'missing'
  const sameOrganisation = publication.supplierOrgNumber === organisation
  if (sameOrganisation !== (publication.supplierEdielId === ediel)) return 'conflict'
  return sameOrganisation ? 'own' : 'other'
}

/** Prövar ärendet på nytt mot de uppgifter som gällde händelsedagen. Beslutet kommer från reviewLastResort. */
export function reviewCase(caseId: string, state: LastResortStateInput, context: LastResortContext, reviewedOn: string,
  snapshot?: LastResortReview['decision']): LastResortReview {
  // NY.50. Pröva villkoren på nytt men använd den ursprungliga prövningen
  // av valdagens utbud endast så länge den avser exakt samma ärende och parter.
  const input = decisionInput(caseId, snapshot || (state.kind === 'request' && state.close?.outcome === 'contract_started') ? { ...state, choice:null } : state, context, reviewedOn)
  let decision = reviewLastResort(input)
  if (decision.status === 'request_conditions_met' && snapshot?.status === 'request_conditions_met' &&
    snapshot.agreementChoice?.status === 'matched' && snapshot.agreementChoice.catalogueReference === state.choice?.offerId &&
    snapshot.agreementChoice.choiceReference === state.choice.reference && snapshot.agreementChoice.selectedOn === state.choice.selectedOn &&
    state.choice.selectedOn <= reviewedOn && decision.day === snapshot.day && decision.eventId === snapshot.eventId &&
    decision.tenant === snapshot.tenant && decision.environment === snapshot.environment && decision.grid === snapshot.grid &&
    decision.point === snapshot.point && decision.party === snapshot.party && decision.direction === snapshot.direction &&
    decision.supplier.organisation === snapshot.supplier.organisation && decision.supplier.ediel === snapshot.supplier.ediel &&
    decision.supplier.mapping === snapshot.supplier.mapping && decision.supplier.publication === snapshot.supplier.publication) {
    decision = { ...decision, agreementChoice: snapshot.agreementChoice }
  }
  const result = (effect: LastResortEffect, reasons: LastResortReason[] = [], linkSourceId: string | null = null, publicationSourceId: string | null = null) =>
    ({ reviewedOn, edition: LAST_RESORT_RULE_EDITION, decision, effect, reasons, linkSourceId, publicationSourceId })

  if (decision.status === 'outside_period') return result('none', ['before_effective_date'])
  if (decision.status === 'urgent_review' || !decision.supplier) return result('urgent', urgentReasons(state, context))

  const { mapping, publication: publicationId } = decision.supplier
  const link = context.links.find(source => source.id === mapping)
  const publication = context.publications.find(source => source.id === publicationId)
  if (!link || !publication) return result('urgent', ['unclassified'])
  if (link.areaVersion !== publication.areaVersion) return result('urgent', ['area_version_mismatch'], link.id, publication.id)
  if (decision.status === 'outside_request_threshold') return result('no_duty', [], link.id, publication.id)

  const identity = reviewIdentity(publication, context, state.environment)
  if (identity === 'missing') return result('urgent', ['company_identity_missing'], link.id, publication.id)
  if (identity === 'conflict') return result('urgent', ['company_identity_conflict'], link.id, publication.id)
  if (state.kind === 'takeover') return identity === 'own'
    ? result('takeover', [], link.id, publication.id)
    : result('urgent', ['takeover_names_other_supplier'], link.id, publication.id)
  if (identity === 'own' && !state.gridAgreementReference?.trim()) {
    return result('urgent', ['grid_agreement_missing'], link.id, publication.id)
  }
  return result(identity === 'own' ? 'deliver_on_request' : 'other_supplier', [], link.id, publication.id)
}

export function agreementChoiceStatus(review: LastResortReview): string | null {
  return 'agreementChoice' in review.decision ? review.decision.agreementChoice?.status ?? null : null
}

export type LastResortTask = {
  type: 'last_resort_urgent_review' | 'last_resort_request' | 'last_resort_takeover' | 'last_resort_information' | 'last_resort_contract_followup'
  title: string
  description: string
  dueOn: string
  draft?: string
}

/**
 * Utkast till informationen enligt 11 kap. 29–31 §§. Systemet skickar den inte.
 * Villkor, pris och sista dag finns inte i källan och lämnas därför att fylla i.
 */
export function customerInformationDraft(state: LastResortStateInput, context: LastResortContext): string {
  const point = context.point.reference ?? '[FYLL I anläggnings-id]'
  if (state.direction === 'injection') return [
    `Vi har tagit över mottagandet av el i din inmatningspunkt ${point} från och med den ${state.day}.`,
    'Orsaken är att balansansvaret hos din tidigare elleverantör har upphört. Vi är leveransskyldig sistahandsleverantör i området.',
    'Våra villkor för mottagandet: [FYLL I villkoren].',
    `${context.company.name}`,
  ].join('\n\n')
  const kwh = state.forecast?.kwh
  const freeChoice = kwh === undefined
    ? '[KONTROLLERA årsförbrukningen. Vid mindre än 100 000 kWh om året får användaren fritt välja avtal ur vårt utbud.]'
    : reviewLastResortQuantity(state.day, 'takeover', kwh) === 'choice_below' ? 'Du får fritt välja ett avtal ur det utbud som vi erbjuder och marknadsför.' : null
  return [
    `Vi har tagit över elleveransen i din uttagspunkt ${point} från och med den ${state.day}.`,
    'Orsaken är att balansansvaret hos din tidigare elleverantör har upphört. Vi är leveransskyldig sistahandsleverantör i området.',
    'Våra villkor för leveransen: [FYLL I avtal ur vårt marknadsförda utbud, pris och uppsägningstid på högst 14 dagar. Priset per kilowattimme får inte vara bestämt för en viss tidsperiod.]',
    'Teckna snarast, och senast den [FYLL I sista dag], ett nytt leveransavtal med en valfri elleverantör.',
    freeChoice,
    'Om du inte tecknar ett nytt avtal betalar du för elen enligt villkoren ovan.',
    `${context.company.name}`,
  ].filter(Boolean).join('\n\n')
}

/** Uppgifterna som ska vara öppna hos ansvarig person. Före 2027-07-01 och efter avslut finns inga. */
export function planTasks(state: LastResortState, context: LastResortContext): LastResortTask[] {
  if (state.close || state.review.effect === 'none') return []
  const { effect, reasons } = state.review
  const { dueOn } = state
  if (effect === 'urgent') return [{
    type: 'last_resort_urgent_review', dueOn, title: 'Pröva sistahandsleverans skyndsamt',
    description: [...reasons.map(reason => LAST_RESORT_REASONS[reason]), 'Komplettera underlaget och pröva ärendet igen. Ingen leverantör är vald.'].join(' '),
  }]
  if (effect === 'deliver_on_request') return [{
    type: 'last_resort_request', dueOn, title: 'Hantera begäran om sistahandsleverans',
    description: agreementChoiceStatus(state.review) === 'matched'
      ? 'Användarens val är registrerat. Koppla det tecknade avtalet till ärendet. Följ upp Z03L eller Z03LK i det vanliga avtalsflödet före leveransstart.'
      : 'Bolaget är leveransskyldigt. Låt användaren fritt välja ett avtal ur det marknadsförda utbudet och registrera valet (12 kap. 6 §).',
  }]
  if (effect === 'no_duty') return [{
    type: 'last_resort_request', dueOn, title: 'Besvara begäran om sistahandsleverans',
    description: 'Förväntad årsförbrukning är 100 000 kWh eller mer. Skyldigheten i 12 kap. 4 § gäller inte. Pröva ett frivilligt avtal separat och svara användaren.',
  }]
  if (effect === 'other_supplier') return [{
    type: 'last_resort_request', dueOn, title: 'Hänvisa begäran om sistahandsleverans',
    description: 'En annan elleverantör är publicerad som leveransskyldig i området. Hänvisa användaren dit.',
  }]
  const user = state.direction === 'withdrawal'
  const tasks: LastResortTask[] = []
  if (!state.steps.takeover) tasks.push({
    type: 'last_resort_takeover', dueOn, title: user ? 'Ta över leveransen' : 'Ta över mottagandet av el',
    description: `Ta över från och med ${state.day}. Balansansvaret gäller från dagen för anmälan (11 kap. 28 och 32 §§). Meddela balansansvarig och spara en referens till beskedet. Kontrollera kundens uppgifter och registrera villkoren. Systemet väljer ingen PRODAT-kod och skickar inget meddelande.`,
  })
  if (!state.steps.information) tasks.push({
    type: 'last_resort_information', dueOn, title: user ? 'Informera elanvändaren om övertagandet' : 'Informera elproducenten om övertagandet',
    description: user
      ? 'Informera så snart som möjligt om villkoren och uppmana användaren att snarast, och senast en viss dag, teckna ett nytt leveransavtal med en valfri elleverantör (11 kap. 29 §). Utkastet finns i ärendet.'
      : 'Informera så snart som möjligt om villkoren för mottagandet av el (11 kap. 29 §). Utkastet finns i ärendet.',
    draft: customerInformationDraft(state, context),
  })
  if (user && state.steps.information?.contractBy && !state.steps.contractFollowUp) tasks.push({
    type: 'last_resort_contract_followup', dueOn: state.steps.information.contractBy, title: 'Följ upp uppmaningen att teckna nytt avtal',
    description: `Användaren uppmanades att teckna ett nytt leveransavtal senast ${state.steps.information.contractBy}. Registrera resultatet.`,
  })
  return tasks
}

/** Avslut som utfallet tillåter. Ett övertagande kan inte avslutas som genomfört utan sina steg. */
export function allowedOutcomes(state: Pick<LastResortState, 'review' | 'steps' | 'direction'>): LastResortOutcome[] {
  const { effect } = state.review
  const outcomes: LastResortOutcome[] = []
  if (effect === 'deliver_on_request' && agreementChoiceStatus(state.review) === 'matched') outcomes.push('contract_started')
  if (effect === 'no_duty') outcomes.push('declined_no_duty')
  if (effect === 'other_supplier') outcomes.push('referred_other_supplier')
  if (effect === 'takeover' && state.steps.takeover && state.steps.information
      && (state.direction === 'injection' || state.steps.contractFollowUp)) outcomes.push('takeover_completed')
  return [...outcomes, 'withdrawn']
}

/**
 * Villkoren vid övertagande (11 kap. 30 § första stycket). Returnerar felkod eller null.
 * Gäller villkor för elanvändare. För elproducenter anger lagen inga sådana gränser.
 */
export function reviewTakeoverTerms(input: { offer: MarketedOffer | undefined; informedOn: string; noticeDays: number; priceFixedForPeriod: boolean }) {
  const { offer } = input
  if (!offer || !isMarketedOn(offer, input.informedOn)) return 'last_resort_terms_not_marketed'
  if (input.priceFixedForPeriod || offer.contractType === 'fixed' || Number(offer.fixedWeightPercent ?? 0) > 0) return 'last_resort_terms_fixed_price'
  if (!Number.isInteger(input.noticeDays) || input.noticeDays < 0 || input.noticeDays > 14 || (offer.noticeMonths ?? 0) > 0 || (offer.noticeDays ?? 0) > 14) return 'last_resort_terms_notice_too_long'
  if (offer.noticeDays != null && offer.noticeDays !== input.noticeDays) return 'last_resort_terms_notice_mismatch'
  return null
}

export function isCalendarDate(value: string): boolean {
  try {
    return strictIsoDate(value) === value
  } catch {
    return false
  }
}
