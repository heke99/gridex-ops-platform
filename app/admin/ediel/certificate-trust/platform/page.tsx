import { X509Certificate } from 'node:crypto'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import IssuerPanel from './IssuerPanel'
import SendApprovalPanel from './SendApprovalPanel'
import RecipientCheckPanel from './RecipientCheckPanel'
import Link from 'next/link'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { platformTrustOverview, platformTrustReview, sha256, type PlatformReview } from '@/lib/ediel/security/platformTrustAdmin'
import PublicationForm from './PublicationForm'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300
const field = 'mt-1 block w-full rounded-md border p-2 text-sm'
const button = 'rounded-md bg-slate-900 px-4 py-2 font-medium text-white disabled:opacity-50'
const heading = 'text-xl font-semibold'
const panel = 'space-y-4 rounded-lg border p-5'
const path = '/admin/ediel/certificate-trust/platform'
const references = [
  ['originalReference', 'Originalreferens'], ['legalAuthorityReference', 'Rättslig grund'],
  ['processAuthorityReference', 'Processgrund'], ['ownerRegisterReference', 'Ägarregister'],
] as const
const stamp = (value: string) => new Date(value).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm', timeZoneName: 'short' })
const interval = (row: { validFrom: string; validTo: string }) => stamp(row.validFrom) + ' – ' + stamp(row.validTo)
const label = (row: { receiverEdielId: string; registerVersion: string }) => 'Ediel-id ' + row.receiverEdielId + ' · ' + row.registerVersion
function Fingerprints({ title, hashes }: { title: string; hashes: string[] }) {
  if (!hashes.length) return null
  return <div><p>{title}</p>{hashes.map(hash => <code className="block break-all text-xs" key={hash}>{hash}</code>)}</div>
}

function certificateHash(pem: string) {
  try { return sha256(new X509Certificate(pem).raw) }
  catch { return 'Certifikatet kunde inte läsas. Avslå och rätta underlaget.' }
}

function Decision({ item, actor }: { item: PlatformReview; actor: string }) {
  const hidden = <>
    <input type="hidden" name="proposalId" value={item.id} />
    <input type="hidden" name="reviewSha256" value={item.reviewSha256} />
  </>
  return <section className={panel} aria-labelledby="review">
    <h2 className={heading} id="review">Granska {label(item)}</h2>
    <p>{interval(item)}</p>
    {item.scope.replacesEditionId && <p className="rounded border border-amber-500 p-3">
      Ett godkännande ersätter omedelbart beslut {item.scope.replacesEditionId}. Det tidigare beslutet återupptas inte när det nya löper ut.
    </p>}
    <p>Förslaget lämnades {stamp(item.proposedAt)} av {item.proposedBy}.</p>
    <dl>{references.map(([key, title]) => <div key={key} className="py-1">
      <dt className="font-medium">{title}</dt><dd className="break-words">{item.scope[key]}</dd>
    </div>)}</dl>
    <Fingerprints title={'Originalregister · ' + item.originalSize + ' byte · SHA-256'} hashes={[item.originalSha256]} />
    {item.recipients.map(r => <div key={r.id} className="space-y-1">
      <Fingerprints title={'Mottagare · ' + r.addresses.join(', ')} hashes={[r.fingerprintSha256]} />
      <p>Meddelandekod · {r.businessCode ?? 'Alla på godkänd väg'}</p>
      <p className="text-xs">Certifikat-id {r.id}</p>
    </div>)}
    <Fingerprints title="Rotcertifikat · SHA-256" hashes={item.materials.anchors.map(certificateHash)} />
    <Fingerprints title="Mellanliggande certifikat · SHA-256" hashes={item.materials.intermediates.map(certificateHash)} />
    <Fingerprints title="Spärrlistor · SHA-256 för PEM-texten" hashes={item.materials.crls.map(sha256)} />
    <p>Hämtning av spärrlistor</p>
    <ul className="break-all text-sm">{item.materials.crlDistributionPoints.map(url => <li key={url}>{url}</li>)}</ul>
    {actor === item.proposedBy ? <p>En annan superadmin måste fatta beslutet.</p> : <>
      <PublicationForm>
        {hidden}
        <label>Välj din oberoende kopia av samma offentliga originalregister<input className={field} type="file" name="originalRegister" required /></label>
        <label><input type="checkbox" name="approvePlatform" value="yes" required /> Jag har jämfört mottagare, adresser, meddelandekoder, alla fingeravtryck, giltighet, utfärdare och spärrlistor med underlaget för alla bolag.</label>
        <button className={button} name="decision" value="approve">Godkänn för alla bolag i produktion</button>
      </PublicationForm>
      <PublicationForm>{hidden}<button className="rounded border px-4 py-2" name="decision" value="reject">Avslå förslaget</button></PublicationForm>
    </>}
  </section>
}

function NewProposal({ editions }: { editions: Awaited<ReturnType<typeof platformTrustOverview>>['editions'] }) {
  return <details className={panel}>
    <summary className="cursor-pointer font-semibold">Föreslå ett nytt gemensamt godkännande</summary>
    <p>Utgå från nätägarens verifierade elvägar och ett aktuellt, behörigt register. Ange hela uppsättningen giltiga mottagarcertifikat, även under ett byte av nycklar.</p>
    <PublicationForm>
      <div className="grid gap-3 md:grid-cols-2">
        <label>Nätägarens Ediel-id<input name="receiverEdielId" inputMode="numeric" pattern="[0-9]{5}" required className={field} /></label>
        <label>Registerversion<input name="registerVersion" required className={field} /></label>
        {references.map(([key, title]) => <label key={key}>{title}<input name={key} required className={field} /></label>)}
        <label>Giltig från (ISO 8601 med tidszon)<input name="validFrom" required className={field} /></label>
        <label>Giltig till (ISO 8601 med tidszon)<input name="validTo" required className={field} /></label>
      </div>
      <label>Ersätt ett gällande beslut för samma nätägare, endast vid byte
        <select name="replacesEditionId" className={field} defaultValue="">
          <option value="">Ersätt inget beslut</option>
          {editions.map(e =>
            <option key={e.id} value={e.id}>{label(e)} · {e.id}</option>)}
        </select>
        <span className="text-sm">Vid ersättning krävs ett nytt versionsnamn och en giltighetstid som har börjat. Bytet gäller direkt vid den andra personens godkännande.</span>
      </label>
      <label>Mottagarcertifikatens SHA-256, ett per rad<textarea name="recipientFingerprints" required className={field} /></label>
      <label>Rotcertifikat (PEM)<textarea name="anchors" required className={field} /></label>
      <label>Mellanliggande certifikat (PEM), om sådana finns<textarea name="intermediates" className={field} /></label>
      <label>Spärrlistor (CRL i PEM)<textarea name="crls" required className={field} /></label>
      <label>Källor för spärrlistor, en adress per rad<textarea name="crlDistributionPoints" required className={field} /></label>
      <label>Offentligt originalregister<input name="originalRegister" required type="file" className={field} /></label>
      <label><input type="checkbox" name="confirmPlatform" value="yes" required /> Jag har granskat det offentliga underlaget och föreslår att det ska gälla alla nuvarande och nya bolag i produktion.</label>
      <button className={button} name="decision" value="propose">Lämna till en annan superadmin</button>
    </PublicationForm>
  </details>
}

export default async function PlatformTrustPage({ searchParams }: { searchParams: Promise<{ proposal?: string; kontroll?: string }> }) {
  const { userId, roles, isPlatformAdmin } = await requirePlatformAdminAccess()
  const { proposal, kontroll } = await searchParams
  const overview = await platformTrustOverview(userId).catch(() => null)
  const review = proposal && overview?.proposals.some(p => p.id === proposal)
    ? await platformTrustReview(userId, proposal).catch(() => null) : null
  return <main className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
    <Link className="underline" href="/admin/ediel/certificate-trust">Förtroende och CRL</Link>
    <h1 className="text-2xl font-semibold">Nätägarnas gemensamma mottagarcertifikat</h1>
    {/* admin_users-only grants may have no user_roles. SQL must verify superadmin before any lookup. */}
    {(isPlatformAdmin === true || roles?.some(isPlatformSuperAdminRole)) && <IssuerPanel />}
    {isPlatformAdmin === true && <Link href="/admin/ediel/certificate-trust/platform/recipients" prefetch={false} className="block underline">
      Visa nätägarnas certifikat för valt bolag
    </Link>}
    {isPlatformAdmin === true && <RecipientCheckPanel started={kontroll === 'startad'} />}
    {(isPlatformAdmin === true || roles?.some(isPlatformSuperAdminRole)) && <SendApprovalPanel />}
    <details className="space-y-4">
      <summary className="cursor-pointer font-semibold">Avancerat · Separata mottagarbeslut och tidigare underlag</summary>
      <p>Den äldre manuella processen nedan kräver två olika superadministratörer. Varje bolags egna kontroller och spärrar gäller fortfarande.</p>
    <p className="rounded-lg bg-amber-50 p-4">Endast offentligt underlag. Ladda aldrig upp eget certifikat, privat nyckel, p12-fil eller lösenord här.</p>
    {!overview ? <p role="alert">Uppgifterna kunde inte läsas. Kontrollera din behörighet som superadmin.</p> : <>
      {overview.crlAlarms.length > 0 && <section className={panel}>
        <h2 className={heading}>Fel vid hämtning av spärrlistor</h2>
        {overview.crlAlarms.map(a => <p className="break-words" key={a.id}>{a.receiverEdielId} · {stamp(a.failedAt)} · {a.code} · {a.url}</p>)}
      </section>}
      <section className={panel}>
        <h2 className={heading}>Väntar på granskning ({overview.proposals.length})</h2>
        {!overview.proposals.length && <p>Inga öppna förslag.</p>}
        {overview.proposals.map(p => <p key={p.id}><Link className="underline" href={path + '?proposal=' + p.id + '#review'}>{label(p)}</Link> · {interval(p)}</p>)}
      </section>
      {proposal && (review ? <Decision key={review.id} item={review} actor={userId} /> :
        <p role="status">Förslaget är avslutat eller kunde inte läsas. Kontrollera besluten nedan.</p>)}
      <NewProposal editions={overview.replaceableEditions} />
      <section className={panel}>
        <h2 className={heading}>Nuvarande och kommande beslut ({overview.editions.length})</h2>
        <p>Varje meddelande kräver också en aktuell, godkänd väg till rätt nätägare.</p>
        {overview.editions.map(e => <details key={e.id} className="space-y-2 text-sm">
          <summary className="cursor-pointer">{label(e)} · {interval(e)}</summary>
          <p>Beslut {e.id} · {stamp(e.decidedAt)} av {e.decidedBy}. Förslaget lämnades av {e.proposedBy}.</p>
          <Fingerprints title="Originalets SHA-256" hashes={[e.originalSha256]} />
          <Fingerprints title="Mottagarcertifikatens SHA-256" hashes={e.recipientFingerprints} />
        </details>)}
      </section>
    </>}
    </details>
  </main>
}
