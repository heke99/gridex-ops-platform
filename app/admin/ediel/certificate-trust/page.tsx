import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { readTrustAdminOverview, type TrustAdminOverview } from '@/lib/ediel/security/trustAdmin'
import { crlAlarmPreviousListText } from '@/lib/ediel/security/crl/crlAlarmText'
import { decideTrustEditionAction, proposeTrustEditionAction } from './actions'

export const dynamic = 'force-dynamic'
const title = 'Förtroendeutgåvor och CRL-larm'
const field = 'w-full rounded border p-2 text-sm'

export default async function CertificateTrustPage() {
  const guard = await requirePlatformAdminAccess()
  const shared = guard.isPlatformAdmin
    ? <p><a className="underline" href="/admin/ediel/certificate-trust/platform">Nätägarnas gemensamma mottagarcertifikat</a></p> : null
  if (!guard.companyId) {
    return <main className="p-6"><h1 className="text-2xl font-semibold">{title}</h1>{shared}<p>Välj ett bolag där du har behörighet att hantera kommunikation.</p></main>
  }
  let data: TrustAdminOverview | null = null
  try { data = await readTrustAdminOverview({ companyId: guard.companyId, actorUserId: guard.userId }) } catch { data = null }
  if (!data) {
    // Fail closed: an unreadable feed is never presented as "no alarms".
    return <main className="p-6"><h1 className="text-2xl font-semibold">{title}</h1>{shared}<p role="alert">Uppgifterna kunde inte läsas med aktuell bolagsbehörighet.</p></main>
  }
  return (
    <main className="mx-auto max-w-4xl space-y-8 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {shared}
      {guard.isPlatformAdmin ? <p><a className="underline" href="/admin/ediel/certificate-trust/certificates">Lagrade certifikat och CRL-källor</a></p> : null}

      <section className="space-y-2" aria-labelledby="proposals">
        <h2 id="proposals" className="text-xl font-semibold">Förslag som väntar på godkännande</h2>
        <p className="text-sm">En utgåva publiceras först när en annan behörig person än förslagsställaren godkänner den.</p>
        {data.rejected?.proposals && <p role="alert">Antal poster som inte kunde visas: {data.rejected.proposals}. Be driftansvarig kontrollera underlaget.</p>}
        {data.proposals.length === 0 ? (data.rejected?.proposals ? null : <p>Inga öppna förslag.</p>) : (
          <ul className="divide-y rounded border">
            {data.proposals.map(p => (
              <li key={p.id} className="space-y-2 p-3">
                <p className="font-medium">{p.receiverEdielId} · {p.environment} · version {p.registerVersion}</p>
                <p className="text-sm">Giltig {p.validFrom} – {p.validTo} · föreslagen {p.proposedAt}{p.proposedBy === guard.userId ? ' av dig (du kan inte godkänna)' : ''}</p>
                <form action={decideTrustEditionAction} className="flex gap-2">
                  <input type="hidden" name="proposalId" value={p.id} />
                  <button name="decision" value="approve" className="rounded border px-3 py-1" disabled={p.proposedBy === guard.userId}>Godkänn</button>
                  <button name="decision" value="reject" className="rounded border px-3 py-1" disabled={p.proposedBy === guard.userId}>Avslå</button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2" aria-labelledby="crl-alarms">
        <h2 id="crl-alarms" className="text-xl font-semibold">Larm: CRL kunde inte hämtas</h2>
        <p className="text-sm">När en ny lista inte går att hämta fortsätter krypterad sändning med den föregående listan, också efter att dess tid har gått ut. Bara certifikat som är giltiga och inte finns i listan används. Saknas listan, eller finns det en lista som inte går att läsa eller inte har börjat gälla, stoppas krypterade affärsmeddelanden.</p>
        {data.rejected?.crlAlarms && <p role="alert">Antal poster som inte kunde visas: {data.rejected.crlAlarms}. Be driftansvarig kontrollera underlaget.</p>}
        {data.crlAlarms.length === 0 ? (data.rejected?.crlAlarms ? null : <p>Inga CRL-larm.</p>) : (
          <ul className="divide-y rounded border" aria-label="CRL-larm">
            {data.crlAlarms.map(a => <li key={a.id} className="p-3 text-sm">{a.failedAt} · {a.code} · <span className="break-all">{a.url}</span> · {crlAlarmPreviousListText(a)}</li>)}
          </ul>
        )}
      </section>

      <section className="space-y-2" aria-labelledby="plaintext-alarms">
        <h2 id="plaintext-alarms" className="text-xl font-semibold">Larm: okrypterat meddelande (mottagaren saknar giltigt certifikat)</h2>
        {data.rejected?.plaintextAlarms && <p role="alert">Antal poster som inte kunde visas: {data.rejected.plaintextAlarms}. Be driftansvarig kontrollera underlaget.</p>}
        {data.plaintextAlarms.length === 0 ? (data.rejected?.plaintextAlarms ? null : <p>Inga klartextlarm.</p>) : (
          <ul className="divide-y rounded border" aria-label="Klartextlarm">
            {data.plaintextAlarms.map(a => <li key={a.id} className="p-3 text-sm">{a.createdAt} · {a.environment} · mottagare {a.receiverEdielId} · meddelande {a.messageId}{a.reason ? ` · orsak: ${a.reason === 'expired' ? 'certifikatet är utgånget' : 'certifikat saknas'}` : ''}</li>)}
          </ul>
        )}
      </section>

      <section className="space-y-2" aria-labelledby="propose">
        <h2 id="propose" className="text-xl font-semibold">Föreslå ny utgåva</h2>
        <form action={proposeTrustEditionAction} className="grid gap-2">
          <label>Miljö <select name="environment" className={field}><option value="test">test</option><option value="production">drift</option></select></label>
          {[['receiverEdielId', 'Motpartens Ediel-id'], ['registerVersion', 'Registerversion'], ['originalReference', 'Originalreferens'], ['legalAuthorityReference', 'Rättslig grund'],
            ['processAuthorityReference', 'Processgrund'], ['ownerRegisterReference', 'Ägarregister'], ['validFrom', 'Giltig från (ISO 8601)'], ['validTo', 'Giltig till (ISO 8601)']]
            .map(([name, label]) => <label key={name}>{label}<input name={name} required className={field} /></label>)}
          <label>Mottagarens fingeravtryck (SHA-256, ett per rad)<textarea name="recipientFingerprints" required className={field} /></label>
          <label>Rot-CA (PEM)<textarea name="anchors" required className={field} /></label>
          <label>Mellanliggande CA (PEM)<textarea name="intermediates" className={field} /></label>
          <label>Start-CRL (PEM)<textarea name="crls" required className={field} /></label>
          <label>CRL-adresser (https, en per rad)<textarea name="crlDistributionPoints" required className={field} /></label>
          <label>Originalregister<input type="file" name="originalRegister" required /></label>
          <button className="rounded border px-3 py-1">Föreslå</button>
        </form>
      </section>
    </main>
  )
}
