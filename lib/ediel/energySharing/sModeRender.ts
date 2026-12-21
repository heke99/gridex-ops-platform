// S-läge: Z13S och Z18S renderas med den befintliga PRODAT-renderaren (renderProdat och
// profilbyggarna). Fältnumren är registrets (prodatFaltPlacering); värdena kommer ur S-lägets
// lagrade post (ediel_energy_sharing_s_requests / _relations) och ändras inte här.
// Undertyp och version väljs av den kanoniska policyn för dagen: S19 och P 27.A-guiden bara med
// bolagets eget aktiveringsbevis; före 2027-04-01 eller utan bevis stoppar policyn renderingen.
import { renderProdat } from '@/lib/ediel/prodat/engine'
import { prodatMessageTypeToken } from '@/lib/ediel/prodat/registry'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { resolveApplicationReferenceForProcess } from '@/lib/ediel/intent/applicationReferencePolicy'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import type { EdielCapabilityActivation } from '@/lib/ediel/core/futureCapabilityPolicy'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { copyReportingSelection, type ExpectedContext } from '@/lib/ediel/prodat/prodatReportingPermissionContext'

export type SModeRenderCustomer = { id: string, qualifier: string, name: string, country: string,
  address?: string | null, postalCode?: string | null, city?: string | null }

export type SModeRenderInput = {
  code: 'Z13' | 'Z18'
  /** Lagrade S-fält per registrets fältnummer (Z13S: 207, 208, 217, 222, 223, 226, 261, 302, 321?, 323?, 506, 513;
   * Z18S: 207, 208, 209, 223, 226, 260, 324, 325, 327). */
  fields: Readonly<Record<string, string>>
  /** Elanvändaren (NAD+UD, registret: R för Z13S och Z18S) ur det bekräftade ärendet. */
  customer: SModeRenderCustomer
  route: { senderEdielId: string, receiverEdielId: string, senderSubAddress?: string | null, receiverSubAddress?: string | null }
  documentReference: string
  interchangeReference: string
  messageReference: string
  environment: 'test' | 'production'
  generatedAt: Date
  activation: EdielCapabilityActivation
  /** Z13S F321/F323: objektets oberoende rapporteringsunderlag (term, kundklassificering, bedömt syfte).
   * Saknas det avgörs fälten inte och renderingen stoppas (PRODAT_REPORTING_UNDETERMINED), precis som för Z13V. */
  reporting?: ExpectedContext | null
}

/** PRODAT-minut (format 203, alltid UTC+1) → renderarens ISO-tid med samma offset. */
function minute(value: string | undefined): string | null {
  if (!value) return null
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value)
  if (!m) throw new Error('ediel_smode_render_minute_invalid')
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+01:00`
}

function required(fields: Readonly<Record<string, string>>, keys: readonly string[]) {
  for (const key of keys) if (!fields[key]?.trim()) throw new Error(`ediel_smode_render_field_missing:${key}`)
}

const Z13S_FIELDS = ['207', '208', '217', '222', '223', '226', '261', '302', '506', '513', '321', '323'] as const
const Z18S_FIELDS = ['207', '208', '209', '223', '226', '260', '324', '325', '327'] as const

export function renderSModeProdat(input: SModeRenderInput) {
  const f = input.fields
  const allowed: readonly string[] = input.code === 'Z13' ? Z13S_FIELDS : Z18S_FIELDS
  const extra = Object.keys(f).filter(key => !allowed.includes(key))
  if (extra.length) throw new Error(`ediel_smode_render_field_not_allowed:${extra.sort().join(',')}`)
  required(f, input.code === 'Z13' ? Z13S_FIELDS.slice(0, 10) : Z18S_FIELDS)
  if (f['223'] !== 'S19') throw new Error('ediel_smode_render_reason_not_s19')
  if (input.code === 'Z18' && input.reporting) throw new Error('ediel_smode_render_reporting_not_allowed')
  if (!input.customer?.id || !input.customer.qualifier || !input.customer.name) throw new Error('ediel_smode_render_customer_required')
  const applicationReference = resolveApplicationReferenceForProcess('metering_permission')
  const common = { family: 'PRODAT', messageCode: input.code, direction: 'outbound', subtypeOrReasonCode: 'S19',
    requestedCapability: 'energy_sharing', capabilityActivation: input.activation, applicationReference,
    referenceDate: currentStockholmCalendarDate(input.generatedAt) } as const
  // Förhandsval av guide och version för dagen; samma policy prövas igen i renderingen.
  const guide = resolveCanonicalEdielPolicy({ ...common, mode: 'catalog_evidence' }).guide
  if (!guide.associationAssignedCode) throw new Error('ediel_smode_render_version_missing')
  const customer = input.customer
  const rendered = renderProdat({
    code: input.code, mode: input.environment, generatedAt: input.generatedAt,
    actor: { senderEdielId: input.route.senderEdielId, receiverEdielId: input.route.receiverEdielId },
    route: { applicationReference, senderSubAddress: input.route.senderSubAddress ?? null, receiverSubAddress: input.route.receiverSubAddress ?? null },
    version: { selectedVersion: guide.associationAssignedCode, messageTypeToken: prodatMessageTypeToken(guide.associationAssignedCode) },
    context: {
      code: input.code, bgmReference: input.documentReference, transactionReference: f['226'],
      senderEdielId: input.route.senderEdielId, receiverEdielId: input.route.receiverEdielId,
      legalSenderId: f['207'], legalReceiverId: f['208'], reasonForTransaction: 'S19',
      requestedCapability: 'energy_sharing', capabilityActivation: input.activation,
      customerName: customer.name, customerId: customer.id, customerIdCodeListQualifier: customer.qualifier,
      customerCountry: customer.country, customerAddress: customer.address ?? null,
      customerPostalCode: customer.postalCode ?? null, customerCity: customer.city ?? null,
      meterPointId: input.code === 'Z18' ? f['209'] : '', gridAreaId: input.code === 'Z18' ? f['260'] : null,
      reportStartDate: input.code === 'Z13' ? minute(f['302']) : null,
      reportEndDate: input.code === 'Z13' ? minute(f['321']) : null,
      reportingFrequency: f['222'] ?? null, meteringMethod: f['217'] ?? null, energyProductId: f['506'] ?? null,
      permissionPurpose: f['323'] ?? null, installationDirection: f['513'] ?? null,
      powerOfAttorneyReference: f['261'] ?? null,
      permissionEndReason: f['324'] ?? null, permissionId: f['325'] ?? null,
      permissionEndDate: input.code === 'Z18' ? minute(f['327']) : null,
      dependentConditionFacts: input.reporting
        ? { market: 'electricity', reportingPermission: copyReportingSelection({ source: input.reporting.source, objects: input.reporting.objects }) }
        : { market: 'electricity' },
      ...(input.reporting ? { reportingContext: input.reporting } : {}),
    },
  })
  const blocking = rendered.issues.filter(issue => issue.severity === 'error')
  if (blocking.length) throw new Error(`ediel_smode_render_blocked:${blocking.map(issue => issue.code).join(',')}`)
  const raw = EdifactEnvelopeCodec.encode({ sender: input.route.senderEdielId, receiver: input.route.receiverEdielId,
    senderSubAddress: input.route.senderSubAddress ?? null, receiverSubAddress: input.route.receiverSubAddress ?? null,
    interchangeReference: input.interchangeReference, acknowledgementRequest: true, createdAt: input.generatedAt, environment: input.environment, applicationReference,
    messages: [{ messageReference: input.messageReference, messageTypeToken: prodatMessageTypeToken(guide.associationAssignedCode), businessSegments: rendered.segments }] })
  return { raw, segments: rendered.segments, version: guide.associationAssignedCode, diagnostics: rendered.diagnostics }
}
