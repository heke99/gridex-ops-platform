import { appendFileSync } from 'node:fs'
const OUT='granskning2/fp/w1/prov/ut_tenant.txt'
const log=(s:string)=>appendFileSync(OUT,s+'\n')
import { it, vi } from 'vitest'
const db = vi.hoisted(() => ({ tables: {} as Record<string, any[]> }))
vi.mock('@/lib/supabase/service', () => {
  function builder(table: string) {
    const filters: ((r: any) => boolean)[] = []; let wantCount = false
    const b: any = {
      select(_c: string, o?: any) { if (o?.count === 'exact') wantCount = true; return b },
      eq(k: string, v: any) { filters.push(r => r[k] === v); return b },
      neq(k: string, v: any) { filters.push(r => r[k] !== v); return b },
      in(k: string, vs: any[]) { filters.push(r => vs.includes(r[k])); return b },
      not(k: string, _op: string, v: string) { const list = v.replace(/[()]/g, '').split(','); filters.push(r => !list.includes(r[k])); return b },
      order() { return b }, limit() { return b }, abortSignal() { return b }, or() { return b },
      maybeSingle() { const rows = run(); return Promise.resolve({ data: rows[0] ?? null, error: null }) },
      then(res: any, rej: any) { const rows = run(); return Promise.resolve({ data: rows, error: null, count: wantCount ? rows.length : null }).then(res, rej) },
    }
    function run() { return (db.tables[table] ?? []).filter(r => filters.every(f => f(r))) }
    return b
  }
  return { supabaseService: { from: (t: string) => builder(t), rpc: () => Promise.resolve({ data: null, error: null }) } }
})
import { resolveTenantForInboundEdiel } from '@/lib/inbound-mail/inboundTenantResolver'
const G = '00000000-0000-4000-8000-0000000000a1', X = '00000000-0000-4000-8000-0000000000b2'
const base = { environment: 'test', valid_from: '2026-01-01T00:00:00Z', valid_to: null }
db.tables = {
  tenant_ediel_profiles: [{ ...base, id: 'pg', company_id: G, market: 'electricity', is_enabled: true }, { ...base, id: 'px', company_id: X, market: 'electricity', is_enabled: true }],
  tenant_actor_identifiers: [{ ...base, id: 'ig', company_id: G, actor_id: 'AG', identifier_type: 'EdielId', identifier_value: '21660' }, { ...base, id: 'ix', company_id: X, actor_id: 'AX', identifier_type: 'EdielId', identifier_value: '55555' }],
  tenant_actor_roles: [{ ...base, id: 'rg1', company_id: G, actor_id: 'AG', role_code: 'energy_service_company' }, { ...base, id: 'rg2', company_id: G, actor_id: 'AG', role_code: 'electricity_supplier' }, { ...base, id: 'rx', company_id: X, actor_id: 'AX', role_code: 'energy_service_company' }],
  tenant_counterparty_relations: [{ ...base, id: 'relx', company_id: X, counterparty_actor_id: 'PG', relation_type: 'ediel_transport_agent', is_enabled: true }],
  platform_actor_identifiers: [{ id: 'pai', actor_id: 'PG', identifier_type: 'EdielId', identifier_value: '21660', is_verified: true, valid_from: '2026-01-01', valid_to: null }],
  ediel_messages: [{ id: 'mx', company_id: X, direction: 'outbound', environment: 'test', message_family: 'PRODAT', message_code: 'Z13', interchange_reference: 'REFX', sender_ediel_id: '21660', receiver_ediel_id: '12345' }],
}
const prodat = (doId: string, unbTo: string) => `UNA:+.? 'UNB+UNOC:3+12345:ZZ+${unbTo}:ZZ+261201:1200+I1++23-DGI-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z14+D1+9+AB'NAD+FR+12345:160:SVK'NAD+DO+${doId}:160:SVK'UNT+5+1'UNZ+1+I1'`
const aperak = (ref: string, doId: string) => `UNA:+.? 'UNB+UNOC:3+12345:ZZ+21660:ZZ+261201:1200+A1++23-DGI-PRODAT'UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+34+AP1+9'RFF+ACW:${ref}'NAD+FR+12345:160:SVK'NAD+DO+${doId}:160:SVK'UNT+6+1'UNZ+1+A1'`
const contrl = (ref: string) => `UNA:+.? 'UNB+UNOC:3+12345:ZZ+21660:ZZ+261201:1200+C1'UNH+1+CONTRL:D:3:UN:E2SE6A'UCI+${ref}+21660:ZZ+12345:ZZ+7'UNT+3+1'UNZ+1+C1'`
async function show(label: string, parsed: any, mailboxCompanyId: string | null = null) {
  const r = await resolveTenantForInboundEdiel({ environment: 'test', mailboxCompanyId, parsed })
  log(`#### ${label}: status=${r.status} company=${r.companyId === G ? 'GRIDEX' : r.companyId === X ? 'X' : r.companyId} cands=${JSON.stringify(r.candidates.map(c => c === G ? 'GRIDEX' : c === X ? 'X' : c))} reason=${r.reasons[0]}`)
}
it('tenant', async () => {
  await show('PRODAT Z14 to X via ombud (UNB 21660, DO 55555)', { rawPayload: prodat('55555', '21660'), senderEdielId: '12345', receiverEdielId: '21660', messageFamily: 'PRODAT', messageCode: 'Z14', applicationReference: '23-DGI-PRODAT', references: {} })
  await show('PRODAT Z14 to Gridex own (UNB 21660, DO 21660)', { rawPayload: prodat('21660', '21660'), senderEdielId: '12345', receiverEdielId: '21660', messageFamily: 'PRODAT', messageCode: 'Z14', applicationReference: '23-DGI-PRODAT', references: {} })
  await show('PRODAT Z14 to X direct UNB 55555 (no ombud)', { rawPayload: prodat('55555', '55555'), senderEdielId: '12345', receiverEdielId: '55555', messageFamily: 'PRODAT', messageCode: 'Z14', applicationReference: '23-DGI-PRODAT', references: {} })
  await show('PRODAT Z14 DO missing', { rawPayload: prodat('', '21660').replace("NAD+DO+:160:SVK'", ''), senderEdielId: '12345', receiverEdielId: '21660', messageFamily: 'PRODAT', messageCode: 'Z14', applicationReference: '23-DGI-PRODAT', references: {} })
  await show('CONTRL for X message, reference found', { rawPayload: contrl('REFX'), senderEdielId: '12345', receiverEdielId: '21660', messageFamily: 'CONTRL', messageCode: null, interchangeReference: 'REFX', references: { UCI: ['REFX'] } })
  await show('CONTRL for X message, reference NOT found', { rawPayload: contrl('REFUNKNOWN'), senderEdielId: '12345', receiverEdielId: '21660', messageFamily: 'CONTRL', messageCode: null, interchangeReference: 'REFUNKNOWN', references: { UCI: ['REFUNKNOWN'] } })
  await show('APERAK for X message (DO 55555), reference found', { rawPayload: aperak('REFX','55555'), senderEdielId: '12345', receiverEdielId: '21660', messageFamily: 'APERAK', messageCode: '34', applicationReference: '23-DGI-PRODAT', interchangeReference: 'A1', references: { ACW: ['REFX'] } })
  await show('APERAK for X message (DO 55555), reference NOT found', { rawPayload: aperak('REFNONE','55555'), senderEdielId: '12345', receiverEdielId: '21660', messageFamily: 'APERAK', messageCode: '34', applicationReference: '23-DGI-PRODAT', interchangeReference: 'A1', references: { ACW: ['REFNONE'] } })
  await show('CONTRL for X, ref found, mailbox bound to GRIDEX', { rawPayload: contrl('REFX'), senderEdielId: '12345', receiverEdielId: '21660', messageFamily: 'CONTRL', messageCode: null, interchangeReference: 'REFX', references: { UCI: ['REFX'] } }, G)
})
