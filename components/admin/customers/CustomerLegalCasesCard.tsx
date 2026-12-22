import { ESTATE_DECISIONS, ESTATE_KINDS, ESTATE_ROLES, SOCIAL_MEASURES, type StaffLegalCase } from '@/lib/customer-legal/staffLegalCaseForm'
import { listStaffLegalCases } from '@/lib/customer-legal/staffLegalCases'
import { currentStockholmCalendarDate, stockholmDateForInstant } from '@/lib/time/stockholm'
import { CloseLegalCaseForm, RegisterEstateCaseForm, RegisterSocialServicesNoticeForm, UpdateLegalCaseForm } from './CustomerLegalCaseForms'

const label = (labels: Record<string, string>, value: unknown) => typeof value === 'string' && Object.hasOwn(labels, value) ? labels[value] : null

function facts(record: StaffLegalCase): Array<[string, string]> {
  const d = record.details
  if (record.kind === 'estate_case') return [
    ['Bolaget fick veta det', record.occurredOn],
    ['Företrädare', `${label(ESTATE_ROLES, d.representativeRole) ?? 'Inte känd'}, ${d.representativeVerified === true ? 'behörighet kontrollerad' : 'behörighet inte kontrollerad'}`],
    ['Besked om avtalet', label(ESTATE_DECISIONS, d.contractDecision) ?? 'Inget besked ännu'],
    ...(typeof d.documentReference === 'string' ? [['Underlag', d.documentReference] as [string, string]] : []),
  ]
  return [
    ['Socialnämnden underrättades', `${record.occurredOn}, kommunkod ${String(d.municipalityCode ?? '–')}`],
    ['Betalningsuppmaning', `${String(d.paymentDemandReference ?? '–')}, skickad ${String(d.paymentDemandSentOn ?? '–')}`],
    ['Skyddad kund', d.protectedCustomer === true ? 'Ja' : d.protectedCustomer === false ? 'Nej' : 'Inte angivet'],
    ['Vald åtgärd', label(SOCIAL_MEASURES, d.chosenMeasure) ?? 'Inte angiven'],
  ]
}
const title = (record: StaffLegalCase) => record.kind === 'estate_case' ? label(ESTATE_KINDS, record.details.estateKind) ?? 'Dödsbo eller konkursbo' : 'Underrättelse till socialnämnden'

export function CustomerLegalCasesCardView({ records, companyId, customerId, canEdit, consumer, contracts, today }: {
  records: StaffLegalCase[] | null; companyId: string; customerId: string; canEdit: boolean; consumer: boolean
  contracts: ReadonlyArray<{ id: string; label: string }>; today: string
}) {
  const target = { companyId, customerId }
  const open = (records ?? []).filter((record) => !record.closedAt), closed = (records ?? []).filter((record) => record.closedAt)
  const hasOpenEstate = open.some((record) => record.kind === 'estate_case')
  return (
    <section aria-labelledby="kund-sarskilda-arenden" className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-800" data-testid="customer-legal-cases">
      <div>
        <h3 id="kund-sarskilda-arenden" className="text-base font-semibold text-slate-950">Dödsbo, konkursbo och socialnämnd</h3>
        <p className="mt-1 text-xs text-slate-600">Ett öppet dödsbo eller konkursbo stoppar nya avtal tills företrädaren är kontrollerad och någon annan tar över anläggningen.</p>
      </div>
      {!records ? <p role="alert" className="text-rose-800">Ärendena kunde inte läsas. Läs om kundkortet.</p> : open.length === 0 ? <p>Inga öppna ärenden.</p> : null}
      {open.map((record) => (
        <article key={record.id} className="grid gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
          <h4 className="font-semibold">{title(record)}</h4>
          <dl className="grid gap-1 md:grid-cols-2">{facts(record).map(([name, value]) => <div key={name}><dt className="text-xs text-slate-600">{name}</dt><dd>{value}</dd></div>)}</dl>
          {canEdit ? <>
            <details><summary className="cursor-pointer font-semibold">Uppdatera</summary><div className="mt-2"><UpdateLegalCaseForm target={target} record={record} /></div></details>
            <details><summary className="cursor-pointer font-semibold">Avsluta</summary><div className="mt-2 grid gap-2">
              {record.kind === 'estate_case' ? <p className="text-xs">När ärendet avslutas kan nya avtal skapas för kunden igen.</p> : null}
              <CloseLegalCaseForm target={target} recordId={record.id} action="close" />
            </div></details>
          </> : null}
        </article>
      ))}
      {canEdit && records && !hasOpenEstate ? <details><summary className="cursor-pointer font-semibold">Registrera dödsbo eller konkursbo</summary>
        <div className="mt-2"><RegisterEstateCaseForm target={target} today={today} /></div></details> : null}
      {canEdit && records && consumer && contracts.length ? <details><summary className="cursor-pointer font-semibold">Registrera underrättelse till socialnämnden</summary>
        <div className="mt-2"><RegisterSocialServicesNoticeForm target={target} today={today} contracts={contracts} /></div></details> : null}
      {closed.length ? <details><summary className="cursor-pointer font-semibold">Avslutade ({closed.length})</summary>
        <ul className="mt-2 grid gap-2">{closed.map((record) => <li key={record.id} className="grid gap-2 rounded-xl border border-slate-200 p-3">
          <span>{title(record)}, {record.occurredOn}. Avslutat {stockholmDateForInstant(new Date(record.closedAt!))}.</span>
          {canEdit && !(record.kind === 'estate_case' && hasOpenEstate) ? <CloseLegalCaseForm target={target} recordId={record.id} action="reopen" /> : null}
        </li>)}</ul></details> : null}
    </section>
  )
}

export default async function CustomerLegalCasesCard({ companyId, customerId, canEdit, consumer, contracts }: {
  companyId: string | null; customerId: string; canEdit: boolean; consumer: boolean; contracts: ReadonlyArray<{ id: string; label: string }>
}) {
  if (!companyId) return null
  let records: StaffLegalCase[] | null = null
  try {
    records = await listStaffLegalCases(companyId, customerId)
  } catch (error) {
    console.error('customer_legal_cases_read_failed', { code: (error as { code?: unknown })?.code ?? null })
  }
  return <CustomerLegalCasesCardView records={records} companyId={companyId} customerId={customerId} canEdit={canEdit} consumer={consumer}
    contracts={contracts} today={currentStockholmCalendarDate()} />
}
