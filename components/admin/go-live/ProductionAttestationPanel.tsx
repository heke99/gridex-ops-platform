// r4456 25.14
import { edielMessageTypeLabel } from '@/lib/ediel/businessLabels'
import Link from 'next/link'
import ProductionApprovalButton from './ProductionApprovalButton'
import { attestCompanyProductionAction, withdrawProductionAttestationAction } from '@/app/admin/platform/go-live/approval-actions'
import { ROLE_LABEL, type ProductionActivationOptions } from '@/lib/ediel/productionActivation'
import { SERVICE_METERING_WAITS, meteringMailGap, pendingMeteringAccess, serviceMeteringWaits } from '@/lib/ediel/productionAttestation'
import type { ApprovalGap, AttestedIdentity, ProductionAttestation, ProductionAttestationView } from '@/lib/ediel/productionAttestation'
import { formatAdminDateTime } from '@/lib/ui/format'

const FIELD = 'mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-950'
const BOUND: Readonly<Record<string, string>> = { transportAgentEdielId: 'Ombudets Ediel-id', unbId: 'Id i UNB', unbEdielIds: 'Id i UNB med subadress', edielAddresses: 'Ediel-adress', systemName: 'System' }
const label = (item: { actorRole: 'supplier' | 'esco'; messageFamily: string }) => `${ROLE_LABEL[item.actorRole]}, ${edielMessageTypeLabel(item.messageFamily)}`
const MISSING = 'saknas, kan fyllas i senare'
const requiresSystem = (identity: AttestedIdentity) => !('approvalFormVersion' in identity && identity.approvalFormVersion === 2)

function Identity({ identity, saved = false }: { identity: AttestedIdentity; saved?: boolean }) {
  const legacy = saved && requiresSystem(identity)
  const rows: Array<[string, string]> = [
    ['Bolagets Ediel-id', identity.legalEdielId ?? 'saknas'],
    ['Ombudets Ediel-id', identity.transportAgentEdielId === null ? 'inget ombud' : identity.transportAgentEdielId ?? MISSING],
    ['Id i UNB', identity.unbEdielIds?.join(', ') ?? identity.unbId ?? MISSING],
    ['Ediel-adress', identity.edielAddresses?.join(', ') ?? MISSING],
    ['System och version', identity.systemName ? `${identity.systemName}, ${identity.systemVersion}` : legacy ? MISSING : 'Frivilliga uppgifter'],
  ]
  return <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">{rows.map(([name, value]) => <div key={name} className="contents"><dt>{name}</dt><dd className="break-all">{value}</dd></div>)}</dl>
}

function Attestation({ item }: { item: ProductionAttestation }) {
  return (
    <li className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-900">
      <p className="font-bold">{label(item)}: intygat av superadmin utan bilaga</p>
      <p className="mt-1">{item.attestedByName ?? 'Okänd person'}, {formatAdminDateTime(item.attestedAt)}.</p>
      {item.testedOn ? <p className="mt-1">Testdatum enligt superadmin: {item.testedOn}.</p> : null}
      {item.reference ? <p className="mt-1 break-all">Referens enligt superadmin: {item.reference}</p> : null}
      {item.note ? <p className="mt-1">Anteckning: {item.note}</p> : null}
      <Identity identity={item.identity} saved />
      {item.bindings.map((bound) => <p key={`${bound.key}${bound.boundAt}`} className="mt-1 text-xs">{BOUND[bound.key] ?? bound.key} fylldes i {formatAdminDateTime(bound.boundAt)} av {bound.registeredByName ?? 'okänd person'} och hör nu till intyget.</p>)}
      {item.endedAt ? <p className="mt-2 font-semibold">Avslutat {formatAdminDateTime(item.endedAt)}{item.endedByName ? ` av ${item.endedByName}` : ''}: {item.endedReason}</p> : null}
    </li>
  )
}

// Server-only display hint for the first attestation. Never use a shared mailbox or an agent's id.
// EDIEL_INITIAL_ATTESTATION_SUGGESTION = company UUID | legal Ediel id | editable reference
function initialReference(companyId: string, view: ProductionAttestationView | null, live: boolean): string {
  if (!view?.mayAttest || live || view.companyId !== companyId || view.attestations.length || !view.items.length) return ''
  const parts = process.env.EDIEL_INITIAL_ATTESTATION_SUGGESTION?.split('|').map(value => value.trim())
  if (parts?.length !== 3) return ''
  const [tenant, legalId, reference] = parts
  if (tenant !== companyId || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(tenant)
    || !/^[0-9]{5}$/.test(legalId) || !view.items.every(item => !item.approved && item.identity.legalEdielId === legalId)
    || !reference || reference.length > 500 || /[\r\n]/.test(reference)) return ''
  return reference
}

/** Superadmins godkännande. gaps är null när listan inte kunde läsas. */
export function ProductionAttestationPanel({ companyId, view, options, gaps: found, live, approver, contact }: {
  companyId: string; view: ProductionAttestationView | null; options: ProductionActivationOptions | null; gaps: ApprovalGap[] | null; live: boolean
  /** Namn respektive e-post. null betyder att ingen är vald, undefined att valet inte kunde läsas. */
  approver?: string | null; contact?: string | null
}) {
  // Ett fel i kontot stoppar godkännandet före alla andra kontroller och ska därför stå i listan.
  const gaps = found && view && !live && !pendingMeteringAccess(view) ? [meteringMailGap(companyId), ...found] : found
  const reference = initialReference(companyId, view, live)
  const active = view?.attestations.filter((item) => !item.endedAt) ?? []
  const ended = view?.attestations.filter((item) => item.endedAt) ?? []
  const waiting = active.some((item) => !item.settledAt)
  const waitingForSystem = active.some(item => !item.settledAt && !item.identity.systemName && requiresSystem(item.identity))
  const serviceWaits = options !== null && serviceMeteringWaits(options, active.map((item) => `${item.actorRole}|${item.messageFamily}`))
  const held = options?.heldMessages ?? 0
  const missingProofs = view?.platform.filter((item) => !item.met) ?? []
  const open = view?.items.filter((item) => !live || !item.approved) ?? []
  const hasId = view?.items.some((item) => item.identity.legalEdielId) ?? false
  return (
    <section id="godkann-for-produktion" aria-labelledby="godkann-for-produktion-rubrik" className="space-y-5 rounded-3xl border border-emerald-300 bg-emerald-50 p-6 text-slate-950 shadow-sm">
      <div className="max-w-3xl">
        <h2 id="godkann-for-produktion-rubrik" className="text-2xl font-black">Godkänn för produktion</h2>
        <p className="mt-2 text-sm leading-6">En superadmin intygar att bolagets aktörstester är godkända. Skärmbild, resultat och datum behövs inte. System och version är frivilliga här. Kontrollera att proven gäller det system och den version som används i drift.</p>
        <p className="mt-2 text-sm leading-6">Är allt annat klart blir bolaget aktivt direkt. Saknas något sparas godkännandet, och bolaget blir aktivt när det sista är ifyllt. Godkännandet skickar inget.</p>
      </div>
      {view === null ? <p role="alert" className="text-sm font-semibold text-red-800">Godkännandet kunde inte läsas. Ladda om sidan.</p> : null}

      {active.length > 0 ? (
        <div className="space-y-3">
          <h3 className="font-black">Gällande intyg</h3>
          <ul className="grid gap-3 lg:grid-cols-2">{active.map((item) => <Attestation key={item.id} item={item} />)}</ul>
        </div>
      ) : null}
      {waiting ? (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm" role="status">
          <h3 className="font-black">Det här återstår innan bolaget blir aktivt</h3>
          {waitingForSystem ? (
            <p className="mt-1">Ett äldre intyg väntar på system och version. Godkänn igen som superadmin om du vill fortsätta utan att fylla i dem.</p>
          ) : null}
          {gaps === null ? <p className="mt-1">Listan kunde inte läsas. Ladda om sidan.</p>
            : gaps.length === 0 ? (!waitingForSystem && <p className="mt-1">Allt är ifyllt. Bolaget aktiveras inom en kvart, eller direkt om du godkänner igen.</p>)
              : <ul className="mt-2 list-disc space-y-1 pl-5">{gaps.map((gap) => <li key={gap.text}>{gap.text} <Link prefetch={false} href={gap.href} className="font-semibold underline">Öppna</Link></li>)}</ul>}
        </div>
      ) : null}

      {serviceWaits ? <p role="status" className="rounded-2xl border border-slate-300 bg-white p-4 text-sm">{SERVICE_METERING_WAITS}</p> : null}

      {view && !view.mayAttest ? <p className="text-sm font-semibold text-amber-900">Bara en superadmin får godkänna för produktion.</p> : null}
      {view?.items.length === 0 ? <p className="text-sm font-semibold text-amber-900">Bolaget har ingen roll i produktion. <Link href={`/admin/ediel/ny-elhandlare?company=${companyId}`} className="underline">Registrera rollen</Link></p> : null}
      {view && view.items.length > 0 && !hasId ? <p className="text-sm font-semibold text-amber-900">Bolaget saknar ett entydigt Ediel-id i produktion. <Link href={`/admin/ediel/ny-elhandlare?company=${companyId}`} className="underline">Registrera det</Link></p> : null}
      {view?.mayAttest && open.length > 0 ? (
        <form action={attestCompanyProductionAction} className="space-y-4 rounded-2xl border border-emerald-200 bg-white p-4">
          <input type="hidden" name="company_id" value={companyId} />
          <input type="hidden" name="digest" value={`v2:${view.digest}`} />
          <fieldset className="space-y-3">
            <legend className="font-black">Roller och uppgifter som godkänns</legend>
            {open.map((item) => (
              <div key={`${item.actorRole}|${item.messageFamily}`} className="rounded-xl border border-slate-200 p-3 text-sm">
                <label className="flex items-start gap-2 font-bold"><input type="checkbox" name="selection" value={`${item.actorRole}|${item.messageFamily}`} defaultChecked className="mt-1" />{label(item)}</label>
                <Identity identity={item.identity} />
              </div>
            ))}
          </fieldset>
          {missingProofs.length > 0 ? (
            <fieldset className="space-y-2 text-sm">
              <legend className="font-black">Plattformens gemensamma prov</legend>
              <p>De här proven gäller alla bolag och behöver bara intygas en gång.</p>
              {missingProofs.map((item) => (
                <label key={item.type} className="flex items-start gap-2"><input type="checkbox" name="platform" value={item.type} className="mt-1" />
                  {item.type === 'TGT' ? 'Jag intygar att systemtestet (TGT) är godkänt.' : 'Jag intygar att återställning från säkerhetskopia (RESTORE_REPLAY) är provad och godkänd.'}</label>
              ))}
            </fieldset>
          ) : null}
          {held > 0 ? (
            <label className="flex items-start gap-2 text-sm font-semibold text-amber-950"><input type="checkbox" name="confirm_held_messages" value={options?.heldDigest ?? ''} className="mt-1" />
              Spärren har stoppat {held} meddelanden. Jag har kontrollerat dem och vill att de köas igen när bolaget blir aktivt.</label>
          ) : null}
          <details className="text-sm" open={Boolean(reference)}>
            <summary className="cursor-pointer font-semibold">Frivilliga uppgifter</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="font-semibold">Länk eller referens<input name="reference" defaultValue={reference} maxLength={500} className={FIELD} /></label>
              <label className="font-semibold">Testdatum<input name="tested_on" type="date" className={FIELD} /></label>
              <label className="font-semibold sm:col-span-2">Anteckning<input name="note" maxLength={500} className={FIELD} /></label>
            </div>
          </details>
          <label className="flex items-start gap-2 text-sm font-semibold"><input type="checkbox" name="attest" value="yes" required className="mt-1" />Jag intygar att alla aktörstester är godkända för rollerna och uppgifterna ovan.</label>
          {!live && (approver && contact ? <p className="rounded-lg bg-slate-50 p-3 text-sm">
            <strong>{approver}</strong> godkänner de första utskicken. Driftkontakt är <strong>{contact}</strong>. <a className="font-semibold underline" href="#godkannare">Byt godkännare</a> eller <Link prefetch={false} className="font-semibold underline" href={`/admin/companies/${companyId}`}>byt driftkontakt</Link>.
          </p> : <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
            <p>Gör det här innan du godkänner:</p>
            <ul className="mt-1 list-disc pl-5">
              {approver ? null : <li><a className="font-semibold underline" href="#godkannare">Utse den som godkänner</a> längre ned på sidan.</li>}
              {contact ? null : <li><Link prefetch={false} className="font-semibold underline" href={`/admin/companies/${companyId}`}>Välj driftkontakt</Link> på bolagets sida.</li>}
            </ul>
          </div>)}
          <ProductionApprovalButton disabled={!hasId} label="Godkänn för produktion" />
        </form>
      ) : null}
      {view?.mayAttest && active.length > 0 ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold">Ta tillbaka godkännandet</summary>
          <form action={withdrawProductionAttestationAction} className="mt-3 max-w-xl space-y-3">
            <input type="hidden" name="company_id" value={companyId} />
            <p>Nya affärer och affärsmeddelanden stoppas direkt. Kvittenser på det som kommer in fortsätter.</p>
            <label className="block font-semibold">Varför<input name="reason" required maxLength={500} className={FIELD} /></label>
            <button className="rounded-xl border border-red-300 bg-white px-4 py-2 font-black text-red-800">Ta tillbaka godkännandet</button>
          </form>
        </details>
      ) : null}
      {ended.length > 0 ? <details className="text-sm"><summary className="cursor-pointer font-semibold">Avslutade intyg</summary><ul className="mt-3 grid gap-3 lg:grid-cols-2">{ended.map((item) => <Attestation key={item.id} item={item} />)}</ul></details> : null}
    </section>
  )
}
