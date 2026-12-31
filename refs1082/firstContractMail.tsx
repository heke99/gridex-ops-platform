import 'server-only'
import {references,decision as boundDecision,sameSubject,chosen,ends} from './identity'
import { createHash } from 'node:crypto'
import { z } from 'zod'

// Server component for one selected row. No form data selects a row or purpose.
const invitation = 'contract.signature_requested'
const confirmation = 'contract.confirmation_sent'
const purpose = z.enum([invitation, confirmation])
const id = z.string().uuid().regex(/^[0-9a-f-]{36}$/)
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const company = z.string().min(1).max(90).regex(/^[\p{L}\p{M}0-9 .&'()-]+$/u)
  .regex(/\p{L}/u).refine(label => label.replace(/[^0-9]/g, '').length <= 4)
const address = z.string().email().max(254).regex(/^[^\s<>,;]+$/)
const ownerSession = z.object({
  references, decision:boundDecision,
  actor: id, company: id, binding: id, snapshot: id, customer: id, contract: id, request: id, outbox: id, purpose,
  site:id, gridOwnerActor:id, expectedAddress:address, expectedBasis:digest,
  selectedCompany: id, pageCompany: id, companyName: company, active: z.literal(true), strictOwner: z.literal(true),
  authenticated: z.literal(true), canWrite: z.literal(true), frozen: z.literal(false), unique: z.literal(true),
  reviewedContract: z.literal(true), verifiedContact: z.literal(true), uncertain: z.literal(false),
  priorReceipt: z.literal(false), reserved: z.literal(false), attempts: z.literal(0),
  status: z.enum(['queued','blocked_tenant_state']), otherWaiting: z.number().int().nonnegative().safe()
}).strict()
const reviewed = z.object({
  id, bindingId: id, channel: z.literal('customer_email'), purpose, basis: digest,
  address
}).strict()
const packet = z.union([
  z.object({ reviewed, signatureBasis: digest, contractHash: digest }).strict(),
  z.object({ reviewed, confirmationBasis: digest }).strict()
])
const ack = z.object({ companyId:id, bindingId:id, id, purpose, saved:z.literal(true) }).strict()
const readName = 'gridex_review_first_contract_mail_v1'
const decideName = 'gridex_confirm_first_contract_mail_v1'
type Arguments = {
  p_company:string, p_binding:string, p_snapshot:string, p_customer:string,
  p_contract:string, p_request:string, p_id:string, p_purpose:z.infer<typeof purpose>
}
type Decision = Arguments & { p_basis:string, p_proof:string, p_contract_hash:string|null, p_confirm:true }
type Response = { data:unknown, status:number, error:unknown }
export type Source = {
  // One owner session only, created again for each action. No service credentials.
  current: () => Promise<{
    selection:unknown
    rpc: {
      (name:typeof readName, args:Arguments): PromiseLike<Response>
      (name:typeof decideName, args:Decision): PromiseLike<Response>
    }
  } | null>
}

async function prepare(source:Source) {
  const session = await source.current()
  if (!session) return null
  const parsed = ownerSession.safeParse(session.selection)
  if (!parsed.success) return null
  const s = parsed.data
  if (s.company !== s.selectedCompany || s.pageCompany !== s.company ||
      !sameSubject(s.references,s) || !chosen(s.references,s.decision,s.purpose===invitation)) return null
  const args:Arguments = {p_company:s.company, p_binding:s.binding, p_snapshot:s.snapshot, p_customer:s.customer,
    p_contract:s.contract, p_request:s.request, p_id:s.outbox, p_purpose:s.purpose}
  const result = await session.rpc(readName, args)
  const checked = packet.safeParse(result.data)
  if (result.status !== 200 || result.error !== null || !checked.success) return null
  const data = checked.data, row = data.reviewed
  if (row.id !== s.outbox || row.bindingId !== s.binding || row.purpose !== s.purpose ||
      row.address !== s.expectedAddress || row.basis !== s.expectedBasis ||
      ('signatureBasis' in data) !== (s.purpose === invitation)) return null
  const evidence = 'signatureBasis' in data ? {p_proof:data.signatureBasis, p_contract_hash:data.contractHash}
    : {p_proof:data.confirmationBasis, p_contract_hash:null}
  const decision:Decision = { ...args, ...evidence, p_basis:row.basis, p_confirm:true }
  const seen = createHash('sha256').update(JSON.stringify(['contract-mail-display/v2',s,decision,row.address])).digest('hex')
  return {session, s, decision, address:row.address, seen}
}

const field = (kind:z.infer<typeof purpose>) => kind === invitation ? 'confirm_invitation' : 'confirm_receipt'
export async function confirmFirstContractMail(source:Source, seen:string, form:FormData):Promise<'blocked'|'reload'|'saved'> {
  if (!digest.safeParse(seen).success) return 'blocked'
  const entries = Array.from(form.entries()).filter(([k])=>!k.startsWith('$ACTION_'))
  if (entries.length !== 1 || entries[0][1] !== 'approve' ||
      ![field(invitation),field(confirmation)].includes(entries[0][0])) return 'blocked'
  try {
    const current = await prepare(source)
    if (!current || current.seen !== seen || field(current.s.purpose) !== entries[0][0]) return 'blocked'
    // The RPC re-reads both proofs while holding the same locks as the decision.
    // It may only record a decision. A stopped row needs a separate explicit action.
    const response = await current.session.rpc(decideName, current.decision)
    const receipt = ack.safeParse(response.data)
    if (response.error !== null || response.status !== 200 || !receipt.success) return 'reload'
    const a=receipt.data, s=current.s
    return a.companyId===s.company && a.bindingId===s.binding && a.id===s.outbox && a.purpose===s.purpose
      ? 'saved' : 'reload'
  } catch {
    // Unknown outcome. Do not retry the decision or claim a delivery.
    return 'reload'
  }
}

export async function FirstContractMail({source, action}:{
  source:Source
  action:(seen:string,form:FormData)=>Promise<void>
}) {
  const current = await prepare(source).catch(()=>null)
  if (!current) return <p role="alert">Det går inte att verifiera mejlet. Kontrollera bolag, avtal och ägaruppdrag.</p>
  const {s,address,seen} = current
  const link=s.purpose===invitation
  return <section>
    <h2>{link?'Första signeringslänken':'Första avtalsbekräftelsen'}</h2>
    <dl><dt>Bolag</dt><dd>{s.companyName}</dd><dt>Mottagare</dt><dd>{address}</dd>
      <dt>Kundreferens</dt><dd>…{ends(s.references).customer}</dd><dt>Avtalsreferens</dt><dd>…{ends(s.references).contract}</dd>
      <dt>Köpost</dt><dd>…{s.outbox.slice(-8)}</dd></dl>
    <p>{s.status==='queued'?'Mejlet är köat och kan skickas när beslutet har sparats och övriga kontroller är klara.'
      :'Mejlet är stoppat. Efter beslutet behöver du återuppta just detta mejl separat.'}</p>
    <p>Efter första leveranskvittot kan nya mejl av samma typ för bolaget gå automatiskt.
      Övriga väntande mejl är kvar i kön ({s.otherWaiting}).</p>
    {link && <p>När kunden har signerat kan Z03 skickas direkt om du redan har godkänt det och alla kontroller är klara.</p>}
    <p>Beslutet gäller bara den här mejltypen. Z03 och ångerinformation har egna kontroller.</p>
    <form action={action.bind(null,seen)}>
      <label><input type="checkbox" name={field(s.purpose)} value="approve" required />
        Jag godkänner {link?'signeringslänken':'avtalsbekräftelsen'} till den visade mottagaren.</label>
      <button type="submit">Spara mitt beslut</button>
    </form>
  </section>
}
