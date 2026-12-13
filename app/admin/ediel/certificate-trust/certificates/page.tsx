import { requireAdminPageAccess } from '@/lib/admin/guards'
import { readCertificateInventory, type CertificateInventory, type InventoryRow, type OwnCertificateRow } from '@/lib/ediel/security/certificateInventory'
import { crlDistributionPointValid } from '@/lib/ediel/security/crl/crlFetch'
import { readPendingCrlSourceProposals, type PendingCrlSourceProposal } from '@/lib/ediel/security/crlSourceProposals'
import { decideCrlSourceAction, runCrlSourceProposalsNowAction } from './actions'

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

function OwnCertificateList({ rows, label, empty }: { rows: OwnCertificateRow[]; label: string; empty: string }) {
  if (rows.length === 0) return <p>{empty}</p>
  return (
    <ul className="divide-y rounded border" aria-label={label}>
      {rows.map(o => (
        <li key={o.id} className="space-y-1 p-3 text-sm">
          <p className="font-medium">{o.label ?? o.id} · {o.environment} · {o.purpose ?? '–'} · {o.status ?? '–'}</p>
          <p>Issuer: {o.issuer ?? '–'} · Subject: {o.subject ?? '–'}</p>
          <p className="break-all">Fingeravtryck: {o.fingerprint ?? '–'} · giltig {o.validFrom ?? '–'} – {o.validTo ?? '–'}</p>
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
  const runSummary = parseRunSummary((await searchParams)?.run)
  let data: CertificateInventory | null = null
  let proposals: PendingCrlSourceProposal[] | null = null
  try { data = await readCertificateInventory({ scope: { companyId: guard.companyId, isPlatformAdmin: guard.isPlatformAdmin } }) } catch { data = null }
  try { proposals = await readPendingCrlSourceProposals({ companyId: guard.companyId, actorUserId: guard.userId }) } catch { proposals = null }
  if (!data) return <main className="p-6"><h1 className="text-2xl font-semibold">{title}</h1><p role="alert">Certifikaten kunde inte läsas med aktuell behörighet.</p></main>
  return (
    <main className="mx-auto max-w-5xl space-y-8 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="text-sm">Certifikatuppgifterna visas endast för läsning och härleds ur certifikatets DER. Vyn skapar inga förslag: CRL-källor föreslås av ett schemalagt systemjobb, och här godkänner eller avslår en behörig person dem innan de publiceras.</p>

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
        <OwnCertificateList rows={data.own} label="Egna certifikat" empty="Inga egna certifikat." />
      </section>
      {data.sharedOwn.length > 0 ? (
        <section className="space-y-2" aria-labelledby="shared-own">
          <h2 id="shared-own" className="text-xl font-semibold">Plattformsgemensamma certifikat ({data.sharedOwn.length})</h2>
          <OwnCertificateList rows={data.sharedOwn} label="Plattformsgemensamma certifikat" empty="Inga plattformsgemensamma certifikat." />
        </section>
      ) : null}
      <section className="space-y-2" aria-labelledby="expired"><h2 id="expired" className="text-xl font-semibold">Utgångna eller ännu ej giltiga ({data.expired.length})</h2><CertificateList rows={data.expired} label="Utgångna certifikat" /></section>
      {data.unparsable.length > 0 ? <section aria-labelledby="unparsable"><h2 id="unparsable" className="text-xl font-semibold">Kunde inte tolkas ({data.unparsable.length})</h2><ul className="text-sm">{data.unparsable.map(r => <li key={`${r.source}:${r.id}`}>{r.source} · {r.label ?? r.id} · {r.parseError}</li>)}</ul></section> : null}
    </main>
  )
}
