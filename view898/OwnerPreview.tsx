import { z } from 'zod'

// Server-rendered, read-only prototype. The session, current owner and both
// reviewed records must come from the server. No browser data is authoritative.
const uuid = z.string().uuid()
const digest = z.string().regex(/^[0-9a-f]{64}$/)
// Registry names only. Accept short company numbers but never identifiers,
// including personal numbers split by spaces, dashes or punctuation.
const label = z.string().trim().min(1).max(90)
  .regex(/^[\p{L}\p{M}0-9 .&'-]+$/u).regex(/\p{L}/u)
  .refine(text => text.replace(/[^0-9]/g,'').length <= 4)
const number = z.string().regex(/^[A-Z]{1,6}-[0-9]{1,8}$/)
const authority = z.object({
  actorId: uuid, companyId: uuid, bindingId: uuid, releaseId: uuid,
}).strict()
const session = z.object({
  actorId: uuid, selectedCompanyId: uuid, pageCompanyId: uuid, releaseId: uuid,
  authenticated: z.literal(true), companyAccess: z.literal(true),
  activeProduction: z.literal(true), selectionConfirmed: z.literal(true),
  owner: authority.extend({ current: z.literal(true), mode: z.literal('strict') }),
}).strict()
const scope = authority.extend({ customerId: uuid, contractId: uuid, siteId: uuid, gridOwnerActorId: uuid })
const subject = scope.extend({
  company: label, customerNo: number, contractNo: number, siteSuffix: z.string().regex(/^\d{4}$/),
  gridOwner: label, current: z.literal(true), contractHash: digest,
}).strict()
const record = scope.extend({
  contractHash: digest, current: z.literal(true), oneMatch: z.literal(true),
  outboundFrozen: z.boolean(),
})
const address = z.string().email().max(254)
const mail = record.extend({
  channel: z.enum(['customer_email','manual_email']), purpose: z.string(),
  id: uuid, address, verifiedContact: z.literal(true),
  status: z.enum(['queued','blocked_tenant_state']), attempts: z.literal(0),
  otherWaiting: z.number().int().nonnegative(), firstReceipt: z.literal(false),
  reserved: z.literal(false), uncertain: z.literal(false),
  reviewed: z.object({ address, id:uuid, bindingId:uuid, basis:digest, channel:z.string(), purpose:z.string() }).strict(),
  basis: digest,
}).strict()
const z03 = record.extend({
  purpose:z.literal('first_production_prodat_z03'), mode:z.literal('consumption'),
  signed:z.literal(false), disputed:z.literal(false), earlierMessages:z.literal(0),
  allowed:z.literal(false), pending:z.literal(false), automation:z.boolean(),
  sourceHash:digest, currentHash:digest,
}).strict()
const purposes = {
  customer_email: { 'contract.signature_requested':'Inbjudan till signering', 'contract.confirmation_sent':'Avtalsbekräftelse' },
  manual_email: { facility_identifier_lookup:'Begäran om anläggnings-id', metering_values_request:'Begäran om saknade mätvärden' },
} as const
function sameOwner(a:z.infer<typeof authority>, b:z.infer<typeof authority>) {
  return a.companyId===b.companyId && a.actorId===b.actorId && a.bindingId===b.bindingId && a.releaseId===b.releaseId
}
type Selection = z.infer<typeof subject>
function matches(row:z.infer<typeof record>, selected:Selection) {
  return sameOwner(row,selected) && row.customerId===selected.customerId &&
    row.contractId===selected.contractId && row.contractHash===selected.contractHash &&
    row.siteId===selected.siteId && row.gridOwnerActorId===selected.gridOwnerActorId
}
function Warning({children}:{children:string}) {
  return <p className="hold" role="alert">{children}</p>
}
function FirstMail({data,selected}:{data:unknown; selected:Selection}) {
  const validated=mail.safeParse(data)
  const stop=<Warning>Mejlet är spärrat här. Kontrollera köposten, mottagaren och leveranskvittot. Försök inte skicka igen om utfallet är oklart.</Warning>
  if (!validated.success || !matches(validated.data,selected)) return stop
  const m=validated.data, proof=m.reviewed
  const labels: Readonly<Record<string,string>>=purposes[m.channel]
  if (!Object.hasOwn(labels,m.purpose) || proof.channel!==m.channel || proof.purpose!==m.purpose ||
      proof.address!==m.address || proof.id!==m.id || proof.bindingId!==m.bindingId || proof.basis!==m.basis) return stop
  const who=m.channel==='customer_email'?'Kunden':selected.gridOwner
  return <>
    <dl><dt>Ändamål</dt><dd>{labels[m.purpose]}</dd>
      <dt>Mottagare</dt><dd>{who}<br/>{m.address}</dd></dl>
    {m.channel==='customer_email' && m.purpose==='contract.signature_requested' &&
      <p>Kontrollera båda besluten innan kunden får möjlighet att signera. Ett mejl med signeringslänk kan nå kunden direkt.</p>}
    {m.status==='queued' ? <Warning>Mejlet ligger redan i kön. Ett godkännande i den riktiga appen kan göra att det skickas direkt vid nästa kökörning.</Warning>
      : <Warning>Mejlet är stoppat. En behörig person behöver kontrollera det på nytt innan just denna post kan startas om.</Warning>}
    {m.outboundFrozen && <Warning>Utskick är pausade. Pausen måste hanteras separat.</Warning>}
    {m.otherWaiting>0 && <Warning>Fler mejl av samma slag väntar. Kontrollera dem separat för att undvika dubbla utskick.</Warning>}
    <p>Ett första ja skulle gälla bara det här mejlet. Efter ett bekräftat transportkvitto kan nya mejl av samma slag i bolaget gå vidare efter ordinarie kontroller.</p>
  </>
}
function FirstZ03({data,selected}:{data:unknown; selected:Selection}) {
  const validated=z03.safeParse(data)
  if (!validated.success || !matches(validated.data,selected) || validated.data.currentHash!==validated.data.sourceHash) {
    return <Warning>Avvakta med signering. Kontrollera det osignerade avtalet, tidigare beslut, kö och transportkvitto. Gör inget nytt försök vid oklar status.</Warning>
  }
  const z=validated.data
  return <>
    <dl><dt>Ändamål</dt><dd>Anmäl leveransstart</dd>
      <dt>Nätägare</dt><dd>{selected.gridOwner}</dd>
      <dt>Avtalsstatus</dt><dd>Osignerat förbrukningsavtal</dd></dl>
    <p>Ditt ja för just den här kunden och avtalet behövs före signering. Mejlet ger inget sådant tillstånd.</p>
    {z.outboundFrozen && <Warning>Utskick är pausade. Avvakta med signering.</Warning>}
    <p>{z.automation
      ? 'Automatiken är på. Z03 kan skickas när kunden har signerat och alla kontroller är klara.'
      : 'Automatiken är av. Ordna manuell handläggning före signering.'}</p>
    <p>Övriga kunder måste vänta på transportkvittot för första Z03.</p>
  </>
}
export function OwnerPreview({access,selection,firstMail,firstZ03}:{
  access:unknown; selection:unknown; firstMail:unknown; firstZ03:unknown
}) {
  const checked=session.safeParse(access)
  const denied=<Warning>Ägarens uppdrag för valt bolag och aktuell driftversion kunde inte bekräftas. Avvakta med kundstart.</Warning>
  if (!checked.success) return denied
  const s=checked.data
  if (s.actorId!==s.owner.actorId || s.selectedCompanyId!==s.pageCompanyId ||
      s.owner.companyId!==s.pageCompanyId || s.releaseId!==s.owner.releaseId) return denied
  const reviewed=subject.safeParse(selection)
  if (!reviewed.success || !sameOwner(s.owner,reviewed.data)) return denied
  const selected=reviewed.data
  return <section aria-label="Ägarens första beslut">
    <strong>Förhandsvisning · Inget sparas eller skickas här</strong>
    <h1>{selected.company}</h1>
    <p>Kund {selected.customerNo} · Avtal {selected.contractNo} · Anläggningen slutar på {selected.siteSuffix}</p>
    <p>Ett ja till mejlet gäller inte Z03. Ett ja till Z03 gäller inte mejlet.</p>
    <div className="cards">
      <article><h2>Första mejlet</h2><FirstMail data={firstMail} selected={selected}/></article>
      <article><h2>Första Z03</h2><FirstZ03 data={firstZ03} selected={selected}/></article>
    </div>
    <p>Den här översikten ger ingen behörighet och ändrar inga köer eller inställningar.</p>
  </section>
}
