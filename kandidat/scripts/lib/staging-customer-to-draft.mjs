import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { getVerifiedSupplierSwitchActivationReadiness } from '@/lib/operations/supplierSwitchActivation'
import { renderProdat } from '@/lib/ediel/prodat/engine'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { parseInboundEmailContent } from '@/lib/inbound-mail/edielEmailParser'
import { selectedAddressFact, selectedInvoiceeFact } from '@/__tests__/fixtures/prodat-ud'
import { buildCancellationProspectiveZ04 } from '@/scripts/helpers/ediel-cancellation-prospective-source-2ea'

export const month = '2026-11'
export const start = month + '-01'
export const end = '2026-12-01'
export const network = '61001'
const brp = '51002'
const identity = 'REDACTED_NUMBER' // same synthetic subject as the isolated agentSupplyChain fixture
export const sha = x => createHash('sha256').update(x).digest('hex')
export function must(ok, code) {
  if (!ok) throw new Error('A4_' + code)
}

export function fixture(row, run, enabled = false) {
  must(/^[0-9a-f]{32}$/.test(run) && row?.metadata?.a4_proof_run === run &&
    row.metadata.a4_archive_after_run === true && row.outbound_frozen === true &&
    row.ediel_shared_transport_mode === 'disabled' && row.test_mailbox === null &&
    row.production_ediel_id === null && row.live_approved_at === null &&
    row.metadata.test_only === true && row.metadata.e2e === true && row.slug === 'gridex-a4-' + run &&
    row.operating_environment === 'test' && row.default_environment === 'test' &&
    row.live_ediel_enabled === false && row.ediel_production_enabled === false &&
    row.ediel_first_live_send_approved_at === null && row.ediel_production_enabled_at === null &&
    row.production_mailbox === null && row.ediel_mailbox === null &&
    row.ediel_customer_intake_edifact_mode === 'disabled' && row.ediel_primary_production_route_profile_id === null &&
    row.billing_provider_environment === null && row.invoice_export_enabled === false && row.invoice_export_target_system === null &&
    row.billing_settings && typeof row.billing_settings === 'object' && !Array.isArray(row.billing_settings) &&
    (enabled ? isDeepStrictEqual(row.billing_settings.monthly_drafts,{company_id:row.id,mode:'internal',environment:'test'})
      : !Object.hasOwn(row.billing_settings,'monthly_drafts')) &&
    row.billing_automation_enabled === enabled && row.is_paused === false && row.status === 'active' &&
    row.lifecycle_status === 'active' && row.is_active === true && row.archived_at === null &&
    row.ediel_id === '41002' && /^[a-f0-9-]{36}$/.test(row.id), 'fixture')
  return row.id
}

// The public resource id is server-minted. PRODAT uses the separate reference field.
export function verifiedTestPoaReference(run, row) {
  must(/^[0-9a-f]{32}$/.test(run) && row?.reference === 'A4P' + run.toUpperCase() &&
    typeof row.power_of_attorney_reference === 'string' && /^poa_[a-f0-9]{32}$/.test(row.power_of_attorney_reference), 'missing_reference')
  return row.reference
}

// This is an in-memory wire test. No send, outbox, fabricated delivery receipt or database switch.
export function makeSwitch(companyId, run, poa) {
  must(/^[0-9a-f]{32}$/.test(run) && /^[A-Z0-9-]{1,35}$/i.test(poa), 'scope')
  const ref = sha(run).slice(0, 10).toUpperCase()
  const sender = '41002'
  const first = '735999' + BigInt('0x' + sha(run).slice(0, 10)).toString().padStart(11, '0').slice(-11)
  const check = [...first].reduce((n, d, i) => n + Number(d) * (i % 2 ? 1 : 3), 0)
  const point = first + ((10 - check % 10) % 10)
  const document = 'DOC' + ref, transaction = 'LI' + ref, interchange = 'IN' + ref
  const applicationReference = '23-DDQ-PRODAT'
  const messageTypeToken = 'PRODAT:D:97A:UN:E2SE6A'
  const generatedAt = new Date('2026-09-16T10:00:00Z')
  const rendered = renderProdat({ generatedAt,
    code: 'Z03', mode: 'test', variant: 'L', portalSnapshot: { reasonForTransaction: 'Z22', meteringMethod: 'Z03' },
    actor: { senderEdielId: sender, receiverEdielId: network }, route: { applicationReference },
    version: { selectedVersion: 'E2SE6A', messageTypeToken },
    context: {
      code: 'Z03', bgmReference: document, transactionReference: transaction,
      senderEdielId: sender, receiverEdielId: network, legalSenderId: sender, legalReceiverId: network,
      customerName: 'Syntetisk Kund', customerId: identity, customerIdCodeListQualifier: 'SE2', customerIdAgency: '260',
      meterPointId: point, meterPointIdAgency: '9', gridAreaId: 'TES', startDate: start,
      customerAddress: 'Street', customerCity: 'Town', customerPostalCode: '12345', customerCountry: 'SE',
      siteAddress: 'Street', siteCity: 'Town', sitePostalCode: '12345', siteCountry: 'SE',
      reasonForTransaction: 'Z22', meteringMethod: 'Z03', powerOfAttorneyReference: poa, balanceResponsibleId: brp,
      dependentConditionFacts: {
        market: 'electricity', endUserAddressObjects: [selectedAddressFact(point, companyId, '9', identity, ['Street'], 'SE2')],
        invoiceeObjects: [selectedInvoiceeFact(point, companyId, '9', identity, ['Street'], 'SE2', '12345', 'Town')],
      },
    },
  })
  must(rendered.issues.every(issue => issue.severity !== 'error'), 'render')
  const z03 = EdifactEnvelopeCodec.encode({ createdAt: generatedAt,
    sender, receiver: network, senderQualifier: '14', receiverQualifier: '14',
    interchangeReference: interchange, applicationReference, acknowledgementRequest: true, environment: 'test',
    messages: [{ messageReference: 'M1', messageTypeToken, businessSegments: rendered.segments }],
  })
  const z04 = buildCancellationProspectiveZ04({
    external: point, receiver: network, sender, brpEdielId: brp, customerIdentity: {id: identity},
    gridAreaCode: 'TES', caseReference: transaction, requestedStartDate: start,
  })
  const reply = (token, code, businessSegments) => EdifactEnvelopeCodec.encode({
    createdAt: generatedAt, sender: network, receiver: sender, senderQualifier: '14', receiverQualifier: '14', applicationReference,
    interchangeReference: code + ref, environment: 'test', acknowledgementRequest: false,
    messages: [{ messageReference: code, messageTypeToken: token, businessSegments }],
  })
  const contrl = reply('CONTRL:2:2:UN', 'NC', ['UCI+' + interchange + '+' + sender + ':14+' + network + ':14+1'])
  const aperak = reply('APERAK:D:96A:UN:E2SE6A', 'NA', ['BGM+++34','RFF+ACW:' + document,
    'NAD+FR+' + network + ':160:SVK', 'NAD+DO+' + sender + ':160:SVK', 'ERC+100::260', 'RFF+LI:' + transaction])
  return { z03, contrl, aperak, z04, sender, point, transaction, interchange, document, ref, poa }
}

export function checkReply(x) {
  for (const [family, code, wire] of [['PRODAT','Z03',x.z03], ['CONTRL',null,x.contrl], ['APERAK',null,x.aperak], ['PRODAT','Z04',x.z04]]) {
    const outbound = code === 'Z03'
    const env = EdifactEnvelopeCodec.decode(wire)
    const parsed = parseInboundEmailContent({attachmentText: wire})
    must(env.environment === 'test' && env.messageCount === 1 && env.sender === (outbound ? x.sender : network) &&
      env.receiver === (outbound ? network : x.sender) && parsed?.messageFamily === family &&
      (!code || parsed.messageCode === code), 'message_' + (code || family))
  }
  const references = x.z03.split("'").filter(segment => segment.startsWith('RFF+ANJ:'))
  must(references.length === 1 && references[0] === 'RFF+ANJ:' + x.poa && x.z03.includes(x.document) && x.z03.includes(x.transaction) &&
    EdifactEnvelopeCodec.decode(x.z03).interchangeReference === x.interchange, 'z03')
  must(x.contrl.includes("UCI+" + x.interchange + "+" + x.sender + ":14+" + network + ":14+1'"), 'contrl')
  must(x.aperak.includes("RFF+ACW:" + x.document + "'") && x.aperak.includes("RFF+LI:" + x.transaction + "'") &&
    x.aperak.includes("ERC+100::260'") && !x.aperak.includes("ERC+200"), 'aperak')
  const parsed = parseInboundEmailContent({attachmentText: x.z04})
  const request = {message_family:'PRODAT',message_standard:'edifact',environment:'test',direction:'outbound',
    message_code:'Z03',raw_payload:x.z03,created_at:'2026-09-16T10:00:00Z'}
  must(validateEdifactSyntax(request).ok, 'z03_syntax')
  const reply = { ...request, direction:'inbound',message_code:'Z04',raw_payload:x.z04,
    created_at:'2026-09-17T10:00:00Z', message_received_at:'2026-09-17T10:00:00Z',test_flag:1,
    parsed_payload:{subtype:'L',start_date:start,prodatDependentFacts:{market:'electricity',meterReadingsSentInUtilts:false}} }
  const decision = resolveCanonicalRuntimeDecision(reply)
  must(decision.syntaxDecision === 'accepted' && decision.applicationDecision === 'accepted' &&
    decision.functionalDecision === 'accepted', 'z04_validation')
  for (const w of [x.z03,x.z04]) {
    const single = (tag, startWith) => EdifactEnvelopeCodec.decode(w).segments
      .filter(s => s.tag === tag && s.raw.startsWith(startWith)).map(s => s.raw)
    const only = (tag,prefix,expected) => {
      const got = single(tag,prefix)
      must(got.length === 1 && got[0] === expected,'binding_' + tag)
    }
    only('LIN','LIN+','LIN+1++' + x.point + ':::9')
    only('DTM','DTM+92:','DTM+92:REDACTED_NUMBER:203')
    only('RFF','RFF+LI:', 'RFF+LI:' + x.transaction)
    only('RFF','RFF+Z05:', 'RFF+Z05:TES')
    only('NAD','NAD+Z02+', 'NAD+Z02+' + brp + ':160:SVK')
    const ud = single('NAD','NAD+UD+')
    must(ud.length === 1 && ud[0].startsWith('NAD+UD+' + identity + ':SE2:260+'),'identity')
  }
  must(parsed.references.LI?.length === 1 && parsed.references.LI[0] === x.transaction &&
    [x.z03,x.z04].every(w => w.includes(x.point + '::9') && w.includes('REDACTED_NUMBER')), 'z04')
}

// The offer view projects the database VAT fraction directly. Amounts in the draft are SEK.
export function isFixedTestOffer(row) {
  return !!row?.id && row.energy_direction === 'consumption' && row.contract_type === 'fixed' &&
    row.website_channel_status !== 'active' && row.api_channel_status !== 'active' &&
    row.fixed_price_ore_per_kwh === 100 && row.monthly_fee_sek === 0 && row.invoice_fee_sek === 0 &&
    row.vat_rate === 0.25
}

export function draftMatches(x, input) {
  must(x?.status === 'draft' && x.billingMonth === month && x.pricingRunId === null && x.invoiceFee === 0 && x.provider === null && x.sentAt === null &&
    x.companyId === input.companyId && (x.customerId === undefined || x.customerId === input.customerId) && x.billingUnderlayId === input.billingUnderlayId &&
    x.totalKwh === 1000 && typeof x.id === 'string' && x.id.length > 0 &&
    typeof x.amountIncVat === 'number' && Number.isFinite(x.amountIncVat) && x.amountIncVat === 1250 &&
    x.amountExVat === 1000 && x.vatAmount === 250 && Array.isArray(x.lines) && x.lines.length > 0 &&
    /^[a-f0-9]{64}$/.test(x.sourceBasisHash), 'draft')
}

// One complete, fixed civil month, with two meter readings and one billed quantity.
export function monthWire(x) {
  return [
    "UNA:+.? '",
    "UNB+UNOC:3+" + network + ":ZZ+" + x.sender + ":ZZ+261201:1811+" + x.ref + "++23-DDQ-E66-S++1++1'",
    "UNH+1+UTILTS:D:02B:UN:E5SE5A'",
    "BGM+E66::260+D" + x.ref + "+9+AB'",
    "DTM+137:REDACTED_NUMBER:203'",
    "DTM+735:?+0100:406'",
    "MKS+23+E02::260'",
    "NAD+MS+" + network + ":SVK:260'",
    "NAD+MR+" + x.sender + ":SVK:260'",
    "NAD+DDQ'",
    "IDE+24+T" + x.ref + "'",
    "LOC+172+" + x.point + "::9'",
    "LOC+239+TES:SVK:260'",
    "LIN+++8716867000030:::9'",
    "DTM+324:202611010000202612010000:719'",
    "DTM+597:REDACTED_NUMBER:203'",
    "DTM+354:1:802'",
    "STS+7++E88::260'",
    "MEA+AAZ++KWH'",
    "CCI+++E12::260'",
    "CAV+E17::260'",
    "SEQ++1'",
    "RFF+AES:101'",
    "RFF+MG:METER-1'",
    "QTY+220:10000'",
    "DTM+597:REDACTED_NUMBER:203'",
    "CCI+++E22::260'",
    "CAV+E27::260'",
    "SEQ++2'",
    "RFF+AES:101'",
    "QTY+220:11000'",
    "DTM+597:REDACTED_NUMBER:203'",
    "CCI+++E22::260'",
    "CAV+E27::260'",
    "SEQ++3'",
    "QTY+136:1000'",
    "UNT+35+1'",
    "UNZ+1+" + x.ref + "'",
  ].join('\n')
}

// The dated input is simulated. This checks only the ordinary decision function.
export function calendar(x) {
  checkReply(x)
  const state = {status:'accepted', inbound_z04_message_id:sha(x.z04), confirmed_start_date:start, requested_start_date:start}
  const when = '2026-10-31T23:00:00.000000Z'
  const at = new Date('2026-10-31T23:00:00Z')
  const allows = (s, instant, now) => getVerifiedSupplierSwitchActivationReadiness(s,instant,now).ready
  must(!allows(state,when,new Date(at.getTime() - 1)) && allows(state,when,at) &&
    !allows(state,null,at) && !allows({...state, status:'submitted'},when,at) &&
    !allows({...state, inbound_z04_message_id:null},when,at) && !allows({...state,lifecycle_blocked:true},when,at), 'calendar')
}

// The onboarding transaction always records one local audit event. It is not a delivery.
export function checkOnboardingEvent(rows, receipt, companyId) {
  const e=rows?.[0]
  must(Array.isArray(rows) && rows.length === 1 && !!receipt?.operation_id && !!receipt.customer_id &&
    !!receipt.outbox_event_id && !!companyId && e?.company_id === companyId && e.id === receipt.outbox_event_id &&
    e.event_type === 'customer.onboarding_committed' && e.aggregate_type === 'customer_onboarding_operation' &&
    e.aggregate_id === receipt.operation_id && e.idempotency_key === 'customer-onboarding:'+receipt.operation_id &&
    e.subject_customer_id === receipt.customer_id && e.payload?.customer_id === receipt.customer_id &&
    e.payload.cross_tenant_signal_visibility === 'platform_only', 'onboarding_event')
}

export function allowRequest(url, method, project) {
  const x = new URL(url)
  must(x.origin === project && x.protocol === 'https:' && !x.username && !x.password &&
    /^\/rest\/v1\/(rpc\/)?[a-z][a-z0-9_]*$/.test(x.pathname), 'network')
  const resource = x.pathname.split('/').pop()
  must(!x.pathname.startsWith('/rest/v1/rpc/') || !/domain_event|outbox/.test(resource), 'forbidden_write')
  if (method === 'GET' || method === 'HEAD') return
  must(['POST','PATCH'].includes(method) &&
    !/(send|dispatch|approv|transport|outbox|domain_event|invit|invoice_export|customer_invoice|partner|openai|ediel_production|queue_|mailbox|pricing_runs|outbound_requests)/.test(resource),
  'forbidden_write')
}

// A lost response must not leave the disposable tenant's monthly job enabled.
// Never retry a write on an uncertain or changed tenant. The same guard can be closed twice.
export function isolatedMonthlyToggle({companyId, actorUserId, run, read, settings, save, now=Date.now}) {
  let first = null, known = null, writeStart = null, writeEnd = null
  const verify = async () => {
    const row = await read()
    const enabled = row.billing_automation_enabled === true
    must(fixture(row, run, enabled) === companyId, 'toggle_owner')
    const s = await settings(enabled)
    must(s.enabled === enabled && s.version && isDeepStrictEqual(row,await read()),'toggle_concurrent')
    return {row,s}
  }
  const ownEnabled = ({row,s}) => {
    const time = Date.parse(row.updated_at)
    must(first && writeStart !== null && writeEnd !== null && s.enabled && row.updated_by === actorUserId &&
      time >= writeStart && time <= writeEnd && time > Date.parse(first.row.updated_at) &&
      isDeepStrictEqual(row.billing_settings, {...first.row.billing_settings,
        monthly_drafts:{company_id:companyId,mode:'internal',environment:'test'}}) &&
      (!known || known === s.version),'toggle_unknown')
  }
  return {
    async enable() {
      must(first === null,'toggle_repeat')
      const before = await verify()
      must(!before.s.enabled && Number.isFinite(Date.parse(before.row.updated_at)),'toggle_before')
      first = before
      writeStart = now()
      try { must(await save(before.s.version,true),'toggle_write') }
      finally { writeEnd = now() }
      const after = await verify()
      ownEnabled(after)
      known = after.s.version
    },
    async restore() {
      if (!first) return
      const current = await verify()
      if (current.s.enabled) {
        ownEnabled(current)
        // The write uses the currently checked version. A lost restoration
        // response is settled by a read, never by repeating the change.
        try { await save(current.s.version,false) } catch { /* check actual state below */ }
      }
      const restored = current.s.enabled ? await verify() : current
      must(!restored.s.enabled && isDeepStrictEqual(first.row.billing_settings,restored.row.billing_settings),'toggle_restore')
    },
  }
}


// Company status alone does not end inbound tenant resolution. Every test-only
// row must have the same finite lease, even if a runner is interrupted.
export function shortTestLease(profile, identifier, role, companyId, run, now=Date.now()) {
  const start = Date.parse(profile?.valid_from), end = Date.parse(profile?.valid_to)
  must(start <= now && end >= now + 20*60000 && end - start <= 60*60000 &&
    profile?.market === 'electricity' && profile.is_enabled === true &&
    profile.metadata?.a4_proof_run === run && profile.metadata?.test_only === true &&
    identifier?.identifier_type === 'EdielId' && identifier.identifier_value === '41002' &&
    identifier.subaddress === null && !!identifier.actor_id && identifier.actor_id === role?.actor_id &&
    role?.role_code === 'electricity_supplier' &&
    [profile,identifier,role].every(r=>r?.company_id === companyId && r.environment === 'test' &&
      Date.parse(r.valid_from) === start && Date.parse(r.valid_to) === end),'test_identity')
}

// Active contracts and validated underlays must be retained. The canonical
// archive transition pauses this marked tenant without erasing any history.
export function archiveReceipt(receipt, after, companyId, version, run) {
  must(receipt?.company_id === companyId && receipt.changed === true && receipt.status === 'archived' &&
    Number(receipt.state_version) === version+1 && after?.id === companyId && after.status === 'archived' &&
    Number(after.lifecycle_state_version) === version+1 && after.lifecycle_status === 'closing' && after.is_active === false &&
    after.metadata?.a4_proof_run === run && after.metadata.a4_archive_after_run === true &&
    after.metadata.e2e === true && after.metadata.test_only === true && after.slug === 'gridex-a4-'+run &&
    after.outbound_frozen === true && after.ediel_shared_transport_mode === 'disabled' &&
    after.billing_automation_enabled === false && after.invoice_export_enabled === false,'archive')
}
