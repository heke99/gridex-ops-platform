'use client'

import { isIndependentIssuerSource } from '@/lib/ediel/security/issuerSourceReference'
import { useState, useTransition } from 'react'

type Certificate = {
  subject: string
  issuer: string
  sha256: string
  validFrom: string
  validTo: string
  source: string
}

// Public metadata only. The server binds reviewId to this exact verified chain and its sources.
export type IssuerReviewData = {
  reviewId: string
  name: string
  root: Certificate
  intermediates: Certificate[]
  crlSources: string[]
  original?: {source:string,sha256:string,count:number,heldCopies?:number} | null
  blockedReason: string | null
  decision: {
    id: string
    approvedAt: string
    approvedBy: string
    fingerprint: string
    source: string
    revocation: { revokedAt: string, revokedBy: string } | null
  } | null
}

type Approval = { reviewId: string, fingerprint: string, source: string, confirmed: true }
type Comparison = { fingerprint: string, source: string, confirmed: boolean }
type Result = { ok: boolean }
type Props = {
  issuer: IssuerReviewData
  approveAction?: (input: Approval) => Promise<Result>
  revokeAction?: (input: { decisionId: string, confirmed: true }) => Promise<Result>
}

function digest(value: string) {
  const text = value.trim()
  return /^(?:[a-f0-9]{64}|(?:[a-f0-9]{2}:){31}[a-f0-9]{2})$/i.test(text)
    ? text.replaceAll(':', '').toLowerCase() : null
}

function block(issuer: IssuerReviewData) {
  if (issuer.blockedReason !== null) return issuer.blockedReason || 'Kontrollen är inte klar.'
  if (!issuer.reviewId.trim() || !issuer.crlSources.length || issuer.crlSources.some(url => !url.trim()) ||
    [issuer.root, ...issuer.intermediates].some(cert => !digest(cert.sha256) || !cert.source.trim())) {
    return 'Underlaget är ofullständigt. Kontrollera certifikatkedjan och spärrlistorna.'
  }
  const now = Date.now()
  if ([issuer.root, ...issuer.intermediates].some(cert =>
    !(Date.parse(cert.validFrom) <= now && now < Date.parse(cert.validTo)))) {
    return 'Certifikatkedjans giltighet kan inte bekräftas för aktuell tid.'
  }
  return null
}

function independentSource(source: string, issuer: IssuerReviewData) {
  return isIndependentIssuerSource(source, [issuer.root.source, ...issuer.intermediates.map(cert => cert.source), ...issuer.crlSources])
}

// UX checks only. Server actions must authorize, revalidate the evidence, and record actor and time.
export function issuerApproval(issuer: IssuerReviewData, input: Comparison): Approval | null {
  const fingerprint = digest(input.fingerprint)
  if (issuer.decision || block(issuer) || !input.confirmed || !fingerprint ||
    fingerprint !== digest(issuer.root.sha256) || !independentSource(input.source, issuer)) return null
  return { reviewId: issuer.reviewId, fingerprint, source: input.source.trim(), confirmed: true }
}

const stamp = (value: string) => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('sv-SE', {
  timeZone: 'Europe/Stockholm', timeZoneName: 'short',
}) : 'okänd tid'

function CertificateInfo({ title, cert }: { title: string, cert: Certificate }) {
  return <section className="space-y-1 break-words rounded border p-3 text-sm">
    <h3 className="font-semibold">{title} · {cert.subject}</h3>
    <p>Utfärdat av {cert.issuer}</p>
    <p>Giltighet från {stamp(cert.validFrom)} till {stamp(cert.validTo)}</p>
    <p className="break-all">Källa · {cert.source}</p>
    <p>SHA-256 <code className="block break-all">{cert.sha256}</code></p>
  </section>
}

const field = 'mt-1 block w-full rounded-md border p-2 text-sm'
const button = 'rounded-md px-4 py-2 font-medium text-white disabled:opacity-50'

function Review({ issuer, approveAction, revokeAction }: Props) {
  const { root, decision, original } = issuer
  const [fingerprint, setFingerprint] = useState('')
  const [source, setSource] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [revoking, setRevoking] = useState(false)
  const [understood, setUnderstood] = useState(false)
  const [pending, startTransition] = useTransition()
  const [result, setResult] = useState<Result | null>(null)
  const reason = block(issuer)
  const comparison = original
    ? { fingerprint:original.sha256,source:original.source,confirmed:true }
    : { fingerprint,source,confirmed }
  const approval = issuerApproval(issuer, comparison)
  const matches = digest(fingerprint) === digest(root.sha256) && !!digest(root.sha256)

  function decide(action: () => Promise<Result>) {
    if (pending || result?.ok) return
    setResult(null)
    startTransition(async () => {
      try { setResult(await action()) }
      catch { setResult({ ok: false }) }
    })
  }

  return <section className="space-y-4 rounded-lg border p-5">
    <h2 className="text-xl font-semibold">{issuer.name}</h2>
    <p>Beslutet gäller alla bolag och nätägare, även nya. Beslutet öppnar ingen sändväg och skickar inga meddelanden.</p>
    <p>Varje mottagarcertifikat måste prövas separat, även efter förnyelse. Kedja, signatur, giltighet, användning, spärrlista,
      Ediel-id och adress måste stämma.</p>
    <CertificateInfo title="Rotcertifikat" cert={root} />
    {issuer.intermediates.map(cert => <CertificateInfo key={cert.sha256} title="Mellanliggande certifikat" cert={cert} />)}
    <div><h3 className="font-semibold">Källor för spärrlistor</h3>
      <ul className="break-all text-sm">{issuer.crlSources.map(url => <li key={url}>{url}</li>)}</ul>
    </div>
    {reason && <p role="alert" className="text-red-800">{reason}</p>}
    {decision && <div className="space-y-2 break-words">
      {digest(decision.fingerprint) !== digest(root.sha256) &&
        <p role="alert">Beslutet gäller en annan rot. Den nya roten kräver ett eget beslut.</p>}
      <p>Beslutet fattades av {decision.approvedBy} den {stamp(decision.approvedAt)}.</p>
      <p>Beslutets SHA-256 <code className="block break-all">{decision.fingerprint}</code></p>
      <p className="break-all">Oberoende källa · {decision.source}</p>
      {decision.revocation
        ? <p>Återkallad av {decision.revocation.revokedBy} den {stamp(decision.revocation.revokedAt)}.</p>
        : revokeAction && !result?.ok && (!revoking
          ? <button type="button" className={button + ' bg-red-800'} onClick={() => setRevoking(true)}>
            Återkalla utfärdaren för alla bolag
          </button>
          : <div role="group" aria-label="Bekräfta återkallelsen" className="space-y-3 rounded border border-red-300 bg-red-50 p-4 text-red-950">
            <p role="alert"><strong>Återkallelsen går inte att ångra.</strong> Den gäller direkt för alla bolag.
              Samma rotcertifikat kan aldrig godkännas igen, och krypterade meddelanden som bygger på utfärdaren stoppas.</p>
            <label className="block"><input type="checkbox" checked={understood} disabled={pending}
              onChange={event => setUnderstood(event.target.checked)} />
              {' '}Jag förstår att återkallelsen är slutgiltig.</label>
            <div className="flex flex-wrap gap-3">
              <button type="button" className={button + ' bg-red-800'} disabled={pending || !understood}
                onClick={() => { if (understood) decide(() => revokeAction({ decisionId: decision.id, confirmed: true })) }}>
                Återkalla slutgiltigt</button>
              <button type="button" className={button + ' bg-slate-700'} disabled={pending}
                onClick={() => { setRevoking(false); setUnderstood(false) }}>Avbryt</button>
            </div>
          </div>)}
    </div>}
    {!decision && !reason && approveAction && !result?.ok && <fieldset className="grid gap-3" disabled={pending}>
      <legend className="font-medium">{original ? 'Kontrollerad mot originalleveransen' : 'Jämför med utfärdarens oberoende uppgift'}</legend>
      {original ? <div className="space-y-2">
        <p>{original.source}</p>
        <p>SHA-256 från den offentliga roten i P12-filen <code className="block break-all">{original.sha256}</code></p>
        <p>Fingeravtrycken stämmer. Samma rot verifierar spärrlistans signatur och {original.count} certifikatkopplingar för nätägare.</p>
        {issuer.reviewId.startsWith('v3:') && original.heldCopies !== undefined && original.heldCopies > 0 &&
          <p className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-950">
            {original.heldCopies === 1
              ? 'En äldre kopia är kopplad till fel aktör. Den ingår inte i antalet ovan.'
              : `${original.heldCopies} äldre kopior är kopplade till fel aktör. De ingår inte i antalet ovan.`}
            {' '}Godkännandet gäller bara utfärdaren. Felkopplingen kvarstår.
          </p>}
      </div> : <>
      <p>Hämta hela rotens fingeravtryck från utfärdaren via en separat källa. Ange 64 hexadecimala tecken med eller utan kolon.</p>
      <label>Rotens SHA-256 från den oberoende källan
        <input className={field + ' font-mono'} autoComplete="off" spellCheck={false} required
          value={fingerprint} onChange={event => {
            setFingerprint(event.target.value)
            setConfirmed(false)
          }} />
      </label>
      {fingerprint && <p role="status">{matches
        ? 'Hela fingeravtrycket stämmer.' : 'Fingeravtrycket är ofullständigt eller avviker.'}</p>}
      <p>Ange Expisoft eller Steria och en spårbar hänvisning, till exempel datum för originalleveransen
        eller supportens ärendenummer. Lämna aldrig lösenord, nycklar eller LDAP-adresser.</p>
      <label>Hänvisning till utfärdarens oberoende källa
        <input className={field} autoComplete="off" required maxLength={500}
          value={source} onChange={event => {
            setSource(event.target.value)
            setConfirmed(false)
          }} />
      </label>
      {source && !independentSource(source, issuer) && <p role="alert">Ange en separat källa hos utfärdaren.</p>}
      <label><input type="checkbox" disabled={!matches || !independentSource(source, issuer)}
        checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        {' '}Jag har kontrollerat hela rotens SHA-256 mot den oberoende källan.</label>
      </>}
      <button type="button" className={button + ' bg-slate-900'} disabled={pending || !approval}
        onClick={() => {
          const current = issuerApproval(issuer, comparison)
          if (current) decide(() => approveAction(current))
          else setConfirmed(false)
        }}>Godkänn utfärdaren för alla bolag</button>
    </fieldset>}
    {pending && <p role="status">Sparar beslutet …</p>}
    {result?.ok && <p role="status">Beslutet har sparats. Uppdatera sidan för att se aktuell status.</p>}
    {result?.ok === false && <p role="alert">Beslutet kunde inte bekräftas. Kontrollera aktuell status innan du försöker igen.</p>}
  </section>
}

export default function IssuerReview(props: Props) {
  const { reviewId, root, decision } = props.issuer
  return <Review key={JSON.stringify([reviewId, root.sha256, decision?.id, decision?.revocation?.revokedAt])} {...props} />
}
