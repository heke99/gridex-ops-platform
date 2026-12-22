import { renewalOrderWindow } from '@/lib/ediel/operations/transitions166'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { IN_USE_STATUSES, readCertificateImpact, type CertificateImpact } from '@/lib/ediel/certificates/affectedCompanies'
import { readCertificateInventory, type CertificateInventory, type InventoryRow, type OwnCertificateRow } from '@/lib/ediel/security/certificateInventory'
import { crlDistributionPointValid } from '@/lib/ediel/security/crl/crlFetch'
import { readPendingCrlSourceProposals, type PendingCrlSourceProposal } from '@/lib/ediel/security/crlSourceProposals'
import { readCertificateRenewals, renewalFeedback, renewalReviewText, type ReviewedRenewalCase } from '@/lib/ediel/security/certificateRenewal'
import { formatAdminDateTime } from '@/lib/ui/format'
import { decideCrlSourceAction, runCrlSourceProposalsNowAction, saveCertificateRenewalAction } from './actions'

export const dynamic = 'force-dynamic'
const title = 'Lagrade certifikat och CRL-källor'
const STATUS: Record<string, string> = { valid: 'Giltigt', expires_soon: 'Går snart ut', expired: 'Utgånget', not_yet_valid: 'Ännu inte giltigt' }

function CertificateList({ rows, label }: { rows: InventoryRow[]; label: string }) {
  if (rows.length === 0) return <p>Inga certifikat.</p>
  return (
    <ul className="divide-y rounded border" aria-label={label}>
      {rows.map(r => {
        const p = r.parsed!
        return (
          <li key={`${r.source}:${r.id}`} className="space-y-1 p-3 text-sm">
            <p className="font-medium">{r.label ?? r.id} · {r.environment} · {r.source}</p>
            <p>Subject: {p.subject}</p>
            <p>Issuer: {p.issuer}</p>
            <p>Giltighet: {p.notBefore} – {p.notAfter} · <strong>{STATUS[p.validity]}</strong></p>
            <p className="break-all">SHA-256 (ur DER): {p.fingerprintSha256}{r.fingerprintMismatch ? <strong role="alert"> · Avviker från lagrat {r.storedFingerprint}</strong> : null}</p>
            <p>Användning: {r.purpose ?? '–'} · keyUsage {p.keyUsage.join(', ') || '–'} · EKU {p.extendedKeyUsage.join(', ') || '–'}</p>
            <p className="break-all">CDP: {p.crlDistributionPoints.length ? p.crlDistributionPoints.join(' · ') : 'saknas'}{r.cdpColumnMismatch ? <strong> · lagrad CDP-kolumn avviker</strong> : null}</p>
          </li>
        )
      })}
    </ul>
  )
}

function RenewalDate({ row, reviewedAt }: { row: OwnCertificateRow; reviewedAt: string }) {
  if (row.usage !== 'inbound_private' && row.usage !== 'sender_signing') return null
  if (!row.status || !IN_USE_STATUSES.includes(row.status)) return null
  const cert = row.parsed
  if (!cert || (row.fingerprint && cert.fingerprintSha256 !== row.fingerprint)) {
    return <p>Kontrollera det publika certifikatet innan du planerar förnyelsen.</p>
  }
  const { lastOrderDay, overdue, dueToday } = renewalOrderWindow(cert.notAfter, reviewedAt)
  return (
    <p>
      Certifikatets utgångstid <time dateTime={cert.notAfter}>{cert.notAfter}</time>.{' '}
      {row.validTo && Date.parse(row.validTo) !== Date.parse(cert.notAfter)
        ? <strong>Lagrat slutdatum avviker. Kontrollera certifikatet. </strong> : null}
      Sista beställningsdag <time dateTime={lastOrderDay}>{lastOrderDay}</time> (svensk tid).
      {overdue ? <strong> Beställningsdagen har passerat.</strong> : dueToday ? <strong> Sista dagen är i dag.</strong> : null}
      {' '}Kontrollera om beställningen är gjord.
    </p>
  )
}

/** NY.55: berörda bolag, ansvarig och om adressen i certifikatet är den som används. */
function Impact({ row, impact }: { row: OwnCertificateRow; impact: Map<string, CertificateImpact> | null }) {
  if (!row.usage || !RENEWABLE.includes(row.usage) || !row.status || !IN_USE_STATUSES.includes(row.status)) return null
  if (impact === null) return <p role="alert">Berörda bolag kunde inte läsas.</p>
  const found = impact.get(row.id)
  if (!found) return <p role="alert">Berörda bolag kunde inte läsas.</p>
  return <>
    {found.addressMismatch.length > 0 ? <p role="alert"><strong>Certifikatet är inte utfärdat till adressen som används: {found.addressMismatch.join(', ')}.</strong></p> : null}
    {found.companies.length === 0 ? <p>Berörda bolag: inga.</p> : <>
      <p>Berörda bolag ({found.companies.length}):</p>
      <ul className="list-disc pl-5">{found.companies.map(company => <li key={company.companyId}>{company.name} · {company.responsible ? `ansvarig: ${company.responsible}` : <strong>ansvarig saknas</strong>}</li>)}</ul>
    </>}
  </>
}

type RenewalContext = { impact: Map<string, CertificateImpact> | null; cases: ReviewedRenewalCase[] | null; candidates: OwnCertificateRow[]; userEmail: string | null }
const FIELD = 'mt-1 block w-full rounded border px-2 py-1'
const RENEWABLE = ['inbound_private', 'sender_signing']

function TimeFields({ id, label }: { id: string; label: string }) {
  return <>
    <label htmlFor={`${id}-at`}>{label} (svensk tid)<input id={`${id}-at`} name="at" type="datetime-local" required className={FIELD} /></label>
    <label htmlFor={`${id}-offset`}>Om klockslaget inträffar två gånger<select id={`${id}-offset`} name="offset" defaultValue="" className={FIELD}><option value="">Välj automatiskt</option><option value="120">Sommartid</option><option value="60">Vintertid</option></select></label>
  </>
}

/** C07: ett sparat ärende per certifikat. Formuläret beställer eller installerar ingenting. */
function RenewalCase({ row, context }: { row: OwnCertificateRow; context: RenewalContext }) {
  if (!row.usage || !RENEWABLE.includes(row.usage) || !row.parsed) return null
  if (context.cases === null) return <p role="alert">Förnyelseärendet kunde inte läsas.</p>
  const renewal = context.cases.find(item => item.certificate_id === row.id && item.fingerprint_sha256 === row.parsed!.fingerprintSha256)
  const id = `renewal-${row.id}`
  if (!renewal) return (
    <details className="rounded border p-3"><summary className="cursor-pointer font-medium">Öppna förnyelseärende</summary>
      <form action={saveCertificateRenewalAction} className="mt-2 grid gap-3 md:grid-cols-2">
        <input type="hidden" name="step" value="open" /><input type="hidden" name="certificateId" value={row.id} />
        <label htmlFor={`${id}-handler`}>Ansvarig, e-post<input id={`${id}-handler`} name="handlerEmail" type="email" required defaultValue={context.userEmail ?? ''} className={FIELD} /></label>
        <label htmlFor={`${id}-edition`}>Utgåva av de tekniska reglerna<input id={`${id}-edition`} name="edition" required maxLength={200} className={FIELD} /></label>
        <label htmlFor={`${id}-address`}>Adress i nuvarande certifikat<input id={`${id}-address`} name="address" type="email" required maxLength={320} className={FIELD} /></label>
        <label htmlFor={`${id}-next`}>Adress i nytt certifikat<input id={`${id}-next`} name="nextAddress" type="email" required maxLength={320} className={FIELD} /></label>
        <button type="submit" className="w-fit rounded border px-3 py-1">Öppna ärende</button>
      </form>
    </details>
  )
  const replacements = context.candidates.filter(item => item.id !== row.id && item.environment === row.environment && item.parsed && item.usage && RENEWABLE.includes(item.usage))
  return (
    <section aria-label={`Förnyelseärende för ${row.label ?? row.id}`} className="space-y-2 rounded border p-3">
      <p role={renewal.review === 'escalate' && renewal.status !== 'closed' && renewal.status !== 'installed' ? 'alert' : 'status'} className="font-medium">{renewalReviewText(renewal)}</p>
      <dl className="grid gap-1 md:grid-cols-2">
        <div><dt className="font-medium">Ansvarig</dt><dd>{renewal.handler_user_id ? renewal.handler_email : `Saknas. Tidigare ansvarig: ${renewal.handler_email}`}</dd></div>
        <div><dt className="font-medium">Sista beställningsdag</dt><dd>{renewal.lastOrderDay}</dd></div>
        <div><dt className="font-medium">Öppnat</dt><dd>{formatAdminDateTime(renewal.opened_at)}</dd></div>
        <div><dt className="font-medium">Adress</dt><dd>{renewal.address === renewal.next_address ? renewal.address : `${renewal.address} → ${renewal.next_address}`}</dd></div>
        <div><dt className="font-medium">Beställning</dt><dd>{renewal.ordered_at ? `${formatAdminDateTime(renewal.ordered_at)} · ${renewal.order_reference}` : 'Inte registrerad'}</dd></div>
        <div><dt className="font-medium">Installation</dt><dd className="break-all">{renewal.installed_at ? `${formatAdminDateTime(renewal.installed_at)} · ${renewal.installed_fingerprint_sha256}` : 'Inte registrerad'}</dd></div>
        <div><dt className="font-medium">Efterkontroll</dt><dd>{renewal.followed_up_at ? `${formatAdminDateTime(renewal.followed_up_at)} · ${renewal.follow_up_reference}` : renewal.follow_up_on ? `Planerad ${renewal.follow_up_on}` : 'Inte planerad'}</dd></div>
      </dl>
      {renewal.status === 'open' || renewal.status === 'installed' ? (
        <form action={saveCertificateRenewalAction} className="grid gap-3 md:grid-cols-3">
          <input type="hidden" name="step" value={renewal.status === 'open' ? 'order' : 'follow_up'} /><input type="hidden" name="caseId" value={renewal.id} />
          <TimeFields id={id} label={renewal.status === 'open' ? 'Beställningen gjordes' : 'Efterkontrollen gjordes'} />
          <label htmlFor={`${id}-reference`}>{renewal.status === 'open' ? 'Beställningsreferens' : 'Kontrollens referens'}<input id={`${id}-reference`} name="reference" required maxLength={200} className={FIELD} /></label>
          <button type="submit" className="w-fit rounded border px-3 py-1">{renewal.status === 'open' ? 'Registrera beställning' : 'Registrera efterkontroll'}</button>
        </form>
      ) : null}
      {renewal.status === 'ordered' ? (
        <form action={saveCertificateRenewalAction} className="grid gap-3 md:grid-cols-2">
          <input type="hidden" name="step" value="install" /><input type="hidden" name="caseId" value={renewal.id} />
          <label htmlFor={`${id}-new`}>Nytt certifikat<select id={`${id}-new`} name="certificateId" required defaultValue="" className={FIELD}><option value="" disabled>Välj lagrat certifikat</option>
            {replacements.map(item => <option key={item.id} value={item.id}>{item.label ?? item.id} · till {item.parsed!.notAfter.slice(0, 10)}</option>)}</select></label>
          <label htmlFor={`${id}-follow`}>Planerad efterkontroll<input id={`${id}-follow`} name="followUpOn" type="date" required className={FIELD} /></label>
          <TimeFields id={id} label="Installationen gjordes" />
          <button type="submit" className="w-fit rounded border px-3 py-1">Registrera installation</button>
        </form>
      ) : null}
      {renewal.status !== 'closed' ? (
        <form action={saveCertificateRenewalAction} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="step" value="handler" /><input type="hidden" name="caseId" value={renewal.id} />
          <label htmlFor={`${id}-reassign`}>Byt ansvarig, e-post<input id={`${id}-reassign`} name="handlerEmail" type="email" required className={FIELD} /></label>
          <button type="submit" className="rounded border px-3 py-1">Spara ansvarig</button>
        </form>
      ) : null}
    </section>
  )
}

function OwnCertificateList({ rows, label, empty, reviewedAt, renewals }: {
  rows: OwnCertificateRow[]; label: string; empty: string; reviewedAt: string; renewals: RenewalContext
}) {
  if (rows.length === 0) return <p>{empty}</p>
  return (
    <ul className="divide-y rounded border" aria-label={label}>
      {rows.map(o => (
        <li key={o.id} className="space-y-1 p-3 text-sm">
          <p className="font-medium">{o.label ?? o.id} · {o.environment} · {o.purpose ?? '–'} · {o.status ?? '–'}</p>
          <p>Issuer: {o.issuer ?? '–'} · Subject: {o.subject ?? '–'}</p>
          <p className="break-all">Fingeravtryck: {o.fingerprint ?? '–'} · giltig {o.validFrom ?? '–'} – {o.validTo ?? '–'}</p>
          <RenewalDate row={o} reviewedAt={reviewedAt} />
          <Impact row={o} impact={renewals.impact} />
          <RenewalCase row={o} context={renewals} />
          {o.publicPartMissing ? <p><strong>Publik del saknas i DB</strong></p> : <p className="break-all">CDP: {o.parsed!.crlDistributionPoints.join(' · ') || 'saknas'}</p>}
        </li>
      ))}
    </ul>
  )
}

function parseRunSummary(value: string | string[] | undefined) {
  const match = typeof value === 'string' ? /^(\d{1,6})-(\d{1,6})-(\d{1,6})$/.exec(value) : null
  return match ? { planned: Number(match[1]), submitted: Number(match[2]), failed: Number(match[3]) } : null
}

export default async function CertificateInventoryPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  const guard = await requireAdminPageAccess({ allOf: ['communication.write'] })
  if (!guard.companyId) {
    return <main className="p-6"><h1 className="text-2xl font-semibold">{title}</h1><p>Välj ett bolag där du har behörighet att hantera kommunikation.</p></main>
  }
  if (!guard.isPlatformAdmin) {
    return <main className="p-6"><p>Endast plattformens superadmin har åtkomst till certifikat och CRL-källor.</p></main>
  }
  const now = new Date()
  const query = await searchParams
  const runSummary = parseRunSummary(query?.run)
  const renewalOutcome = typeof query?.renewal === 'string' ? query.renewal : null
  let data: CertificateInventory | null = null
  let proposals: PendingCrlSourceProposal[] | null = null
  try { data = await readCertificateInventory({ now, scope: { companyId: guard.companyId, isPlatformAdmin: guard.isPlatformAdmin } }) } catch { data = null }
  try { proposals = await readPendingCrlSourceProposals({ companyId: guard.companyId, actorUserId: guard.userId }) } catch { proposals = null }
  let cases: ReviewedRenewalCase[] | null = null
  try { cases = await readCertificateRenewals({ companyId: guard.companyId, now }) } catch { cases = null }
  let impact: Map<string, CertificateImpact> | null = null
  try { impact = await readCertificateImpact(guard.companyId) } catch { impact = null }
  if (!data) return <main className="p-6"><h1 className="text-2xl font-semibold">{title}</h1><p role="alert">Certifikaten kunde inte läsas med aktuell behörighet.</p></main>
  const renewals: RenewalContext = { impact, cases, candidates: [...data.own, ...data.sharedOwn], userEmail: guard.email ?? null }
  return (
    <main className="mx-auto max-w-5xl space-y-8 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="text-sm">Certifikatuppgifterna visas endast för läsning och härleds ur certifikatets DER. Förnyelseärendet sparas per certifikat. Vyn skapar inga förslag: CRL-källor föreslås av ett schemalagt systemjobb, och här godkänner eller avslår en behörig person dem innan de publiceras.</p>

      <section className="space-y-2" aria-labelledby="crl-proposals">
        <h2 id="crl-proposals" className="text-xl font-semibold">Systemförslag på CRL-källor</h2>
        <form action={runCrlSourceProposalsNowAction} className="flex flex-wrap items-center gap-3">
          <button type="submit" className="rounded border px-3 py-1">Kör förslagsjobbet nu</button>
          <span className="text-sm">Jobbet körs annars varje natt. Förslagen skapas av systemet för det valda bolaget och godkänns här.</span>
        </form>
        {runSummary ? <p role="status" className="text-sm">Senaste körning: {runSummary.planned} planerade, {runSummary.submitted} skapade, {runSummary.failed} misslyckade.</p> : null}
        {proposals === null ? <p role="alert">Förslagen kunde inte läsas med aktuell bolagsbehörighet.</p> : proposals.length === 0 ? <p>Inga väntande förslag.</p> : (
          <ul className="divide-y rounded border" aria-label="Väntande CRL-källor">
            {proposals.map(p => (
              <li key={p.id} className="space-y-1 p-3 text-sm">
                <p className="break-all font-medium">{p.url} · {p.environment}</p>
                <p>Föreslagen av systemet {p.proposedAt} · utfärdare {p.evidence.issuer ?? '–'}</p>
                <ul className="list-disc pl-5">{p.evidence.certificates.map(c => <li key={c.fingerprintSha256} className="break-all">{c.table} · {c.fingerprintSha256}</li>)}</ul>
                <form action={decideCrlSourceAction} className="flex gap-2">
                  <input type="hidden" name="proposalId" value={p.id} />
                  <button name="decision" value="approve" className="rounded border px-3 py-1" disabled={p.proposedBy === guard.userId}>Godkänn</button>
                  <button name="decision" value="reject" className="rounded border px-3 py-1" disabled={p.proposedBy === guard.userId}>Avslå</button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2" aria-labelledby="issuers">
        <h2 id="issuers" className="text-xl font-semibold">CRL-källor per utfärdare</h2>
        {data.issuers.length === 0 ? <p>Inga tolkade certifikat.</p> : data.issuers.map(i => (
          <div key={i.issuer} className="space-y-1 rounded border p-3 text-sm">
            <p className="font-medium">{i.issuer}</p>
            <p>{i.certificateCount} certifikat · miljöer {i.environments.join(', ')}{i.ownCertificateCount ? ` · ${i.ownCertificateCount} egna certifikat har samma utfärdare` : ''}</p>
            <ul className="list-disc pl-5">
              {i.sources.map(s => (
                <li key={s.url} className="break-all">
                  {s.url} · {s.certificateCount} certifikat · {s.environments.join(', ')}{' '}
                  {crlDistributionPointValid(s.url)
                    ? <span>(godtagbar CRL-adress)</span>
                    : <span>(adressen accepteras inte av förslagsflödet)</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section className="space-y-2" aria-labelledby="active"><h2 id="active" className="text-xl font-semibold">Aktiva certifikat ({data.active.length})</h2><CertificateList rows={data.active} label="Aktiva certifikat" /></section>
      <section className="space-y-2" aria-labelledby="own">
        <h2 id="own" className="text-xl font-semibold">Egna certifikat ({data.own.length})</h2>
        {renewalFeedback(renewalOutcome) ? <p role={renewalOutcome === 'saved' ? 'status' : 'alert'} className="rounded border p-3 text-sm font-medium">{renewalFeedback(renewalOutcome)}</p> : null}
        <OwnCertificateList rows={data.own} renewals={renewals} reviewedAt={now.toISOString()} label="Egna certifikat" empty="Inga egna certifikat." />
      </section>
      {data.sharedOwn.length > 0 ? (
        <section className="space-y-2" aria-labelledby="shared-own">
          <h2 id="shared-own" className="text-xl font-semibold">Plattformsgemensamma certifikat ({data.sharedOwn.length})</h2>
          <OwnCertificateList rows={data.sharedOwn} renewals={renewals} reviewedAt={now.toISOString()} label="Plattformsgemensamma certifikat" empty="Inga plattformsgemensamma certifikat." />
        </section>
      ) : null}
      <section className="space-y-2" aria-labelledby="expired"><h2 id="expired" className="text-xl font-semibold">Utgångna eller ännu ej giltiga ({data.expired.length})</h2><CertificateList rows={data.expired} label="Utgångna certifikat" /></section>
      {data.unparsable.length > 0 ? <section aria-labelledby="unparsable"><h2 id="unparsable" className="text-xl font-semibold">Kunde inte tolkas ({data.unparsable.length})</h2><ul className="text-sm">{data.unparsable.map(r => <li key={`${r.source}:${r.id}`}>{r.source} · {r.label ?? r.id} · {r.parseError}</li>)}</ul></section> : null}
    </main>
  )
}
