import Link from 'next/link'
import type { ActorTestingCompanyRow } from '@/lib/ediel/actorTesting'
import type { GoLiveSetupSummary } from '@/lib/ediel/platformGoLive'
import type { CompanyBrpStatus } from '@/lib/ediel/production/companyBrpStatus'
import type { ProductionAttestationView } from '@/lib/ediel/productionAttestation'

export type BeforeAttestationInput = {
  companyId: string
  company: Pick<ActorTestingCompanyRow, 'id' | 'org_number' | 'primary_contact_email' | 'esett_status'>
  view: Pick<ProductionAttestationView, 'companyId' | 'items'> | null
  setup: Pick<GoLiveSetupSummary, 'companyId' | 'sharedMailboxMode' | 'hasSenderIdentity' | 'readErrors'> | null
  brp: CompanyBrpStatus['status'] | null
  approver: boolean | null
  contact: boolean | null
}

type Row = { title: string; detail: string; href: string; status: 'Finns' | 'Åtgärda' | 'Okänt' | 'Kontrollera' }

// Enbart en läshjälp. Uppgifterna får aldrig användas för att avgöra om bolaget ska aktiveras.
export function beforeAttestationRows(input: BeforeAttestationInput): Row[] {
  const { companyId, company, setup, view, brp, approver, contact } = input
  if (company.id !== companyId || (view && view.companyId !== companyId) || (setup && setup.companyId !== companyId)) return []
  const id = encodeURIComponent(companyId)
  const card = '/admin/companies/' + id
  const actor = '/admin/platform/actor-testing/' + id + '#actor-'
  const guide = '/admin/ediel/ny-elhandlare?company=' + id + '&environment=production&step='
  const roles = new Set(view?.items.map(item => item?.actorRole).filter(role => role === 'supplier' || role === 'esco'))
  const supplier = roles.has('supplier')
  const labels = [supplier && 'Elhandlare', roles.has('esco') && 'Energitjänst'].filter(Boolean).join(' och ')
  const identities = view?.items.map(item => item?.identity) ?? []
  const legalId = identities[0]?.legalEdielId
  const consistent = /^[0-9]{5}$/.test(legalId ?? '') && identities.every(identity => identity?.legalEdielId === legalId)
  const reliableSetup = setup?.readErrors?.length ? null : setup
  const rows: Row[] = []
  function add(title: string, detail: string, href: string, found?: boolean | null) {
    const status = found === undefined ? 'Kontrollera' : found === null ? 'Okänt' : found ? 'Finns' : 'Åtgärda'
    rows.push({ title, detail, href, status })
  }

  add('Bolagsuppgifter', 'Ange organisationsnummer, adress och primär e-post.', card + '#company-profile',
    Boolean(company.org_number?.trim() && company.primary_contact_email?.trim()) ? undefined : false)
  add('Roller i produktion', labels || 'Registrera de roller som ska omfattas av intyget.',
    guide + encodeURIComponent('Identitet och roller'), view ? roles.size > 0 : null)
  add('Bolagets Ediel-id', 'Kontrollera att samma nummer gäller för alla roller. Ange bara registrerade extra avsändaradresser.',
    card + '#ediel-actor', view ? consistent : null)
  if (!identities.length || identities.some(item => typeof item?.transportAgentEdielId === 'string' && item.transportAgentEdielId.trim())) {
    add('Ombud och fullmakt', 'Vid ombud behövs avtal, giltigt mandat för varje roll och Svenska kraftnäts godkännande.',
      '/admin/ediel/ombud?company=' + id)
  }
  add('Ediel-brevlåda', 'Kontrollera adressen för varje meddelandetyp och vilket konto som används i drift.',
    actor + 'production_mailbox', !reliableSetup || !view ? null : ['company_specific_mailbox', 'shared_platform_mailbox'].includes(reliableSetup.sharedMailboxMode)
      && identities.length > 0 && identities.every(item => Array.isArray(item?.edielAddresses) && item.edielAddresses.some(value => typeof value === 'string' && value.trim())))
  add('Avsändare för Ediel', 'Stäm av adressen för utgående meddelanden med brevlådans ägare.',
    actor + 'smtp_from_email')
  add('Certifikat för Ediel', reliableSetup?.sharedMailboxMode === 'shared_platform_mailbox'
    ? 'Stäm av det gemensamma certifikatet med plattformen. Bolaget ska inte registrera en egen kopia.'
    : 'Kontrollera valt bolag och produktionsmiljö på målsidan. Vid egen transport behövs ett giltigt certifikat för brevlådan. Be plattformen verifiera bolagskopplingen. Registrera aldrig bolagets eget certifikat som delat.',
    '/admin/ediel/certificates#p12-scope')
  if (supplier) {
    add('Balansansvarig', 'Ange nummer i Ediel och giltighetstid för Sverige.', card + '#brp', brp === null ? null : brp === 'ready')
    add('eSett', 'Kontrollera status för elhandlaren.', actor + 'esett_status', company.esett_status === 'ready')
  }
  add('Avsändaradress för kundmejl', 'Kontrollera avsändarnamn, adress och svarsmottagare.', card + '#email-avsändare')
  add('Avsändardomän', 'Verifiera bolagets domän för kundutskick.', card + '#email-domänverifiering',
    reliableSetup ? reliableSetup.hasSenderIdentity : null)
  add('Driftkontakt', 'Välj en aktiv användare som tar emot larm.', card + '#driftkontakt', contact)
  add('Teknisk kontakt', 'Kontrollera namn och e-post för driftfrågor.', actor + 'technical_contact_email')
  add('Godkännare', 'Utse den som får godkänna de första utskicken.', '#godkannare', approver)
  add('Aktörstester', 'Bekräfta godkända prov för just detta bolag och de valda rollerna i intyget.', '#godkann-for-produktion')
  return rows
}

export function BeforeAttestation(props: BeforeAttestationInput) {
  const rows = beforeAttestationRows(props)
  if (!rows.length) return <p role="alert">Uppgifterna hör inte till samma bolag. Avvakta med intyget och kontakta plattformsansvarig.</p>
  return <section aria-labelledby="fore-intyg" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-900">
    <h2 id="fore-intyg" className="text-xl font-bold">Bolagets uppgifter före intyget</h2>
    <p>Kontrollera uppgifterna med bolaget före godkännandet. Finns betyder att en uppgift har hittats. Systemet prövar villkoren vid godkännandet.</p>
    {rows.some(row => row.status === 'Okänt') && <p role="alert" className="font-semibold text-amber-900">
      Vissa uppgifter gick inte att läsa. Kontrollera dem på respektive sida före intyget.
    </p>}
    <ul className="divide-y divide-slate-200">
      {rows.map(row => <li key={row.href} className="grid gap-1 py-3 sm:grid-cols-[9rem_1fr]">
        <strong className={row.status === 'Åtgärda' || row.status === 'Okänt' ? 'text-amber-900' : 'text-slate-700'}>{row.status}</strong>
        <div><Link prefetch={false} href={row.href} className="font-semibold text-emerald-900 underline">{row.title}</Link>
          <p className="mt-1">{row.detail}</p></div>
      </li>)}
    </ul>
  </section>
}
