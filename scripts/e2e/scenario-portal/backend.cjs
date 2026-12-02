// Synthetic Supabase Auth/REST/RPC boundary for scripts/e2e/scenario-portal/journeys.cjs.
// Derived from the original customer-journey probe (u-678819a4 underlag/kundresa); listens on
// 127.0.0.1:18783 only. Start the app with NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:18783
// NEXT_PUBLIC_SUPABASE_ANON_KEY=synthetic-anon SUPABASE_SERVICE_ROLE_KEY=synthetic-service
// npx next dev --webpack -p 18782 -H 127.0.0.1 (webpack: Turbopack does not follow a symlinked node_modules).
const http = require('node:http')
const company = '10000000-0000-4000-8000-000000000001'
const customer = '20000000-0000-4000-8000-000000000002'
const userId = '30000000-0000-4000-8000-000000000003'
const otherUserId = '30000000-0000-4000-8000-000000000004'
const invoiceId = '40000000-0000-4000-8000-000000000004'
const site = '50000000-0000-4000-8000-000000000005'
const contract = '60000000-0000-4000-8000-000000000006'
const paidId = '40000000-0000-4000-8000-000000000044'
const requestId = '70000000-0000-4000-8000-000000000007'
const dates = { created_at: '2026-11-10T09:00:00Z', updated_at: '2026-11-10T09:00:00Z' }
const owned = { company_id: company, customer_id: customer, ...dates }
const companyB = '10000000-0000-4000-8000-0000000000b2'
const customerB = '20000000-0000-4000-8000-0000000000b2'
const userB = '30000000-0000-4000-8000-0000000000b2'
const ownedB = { company_id: companyB, customer_id: customerB, ...dates }
const data = {
  customer_portal_accounts: [{ ...owned, id: 'a0000000-0000-4000-8000-000000000001', status: 'active', user_id: userId, is_active: true, activated_at: dates.created_at }, { ...ownedB, id: 'a0000000-0000-4000-8000-0000000000b2', status: 'active', user_id: userB, is_active: true, activated_at: dates.created_at }],
  customers: [{ ...owned, id: customer, customer_number: 'K1001', customer_type: 'private', status: 'active', first_name: 'Testkund', last_name: 'Exempel' }, { ...ownedB, id: customerB, customer_number: 'B2002', customer_type: 'private', status: 'active', first_name: 'Betakund', last_name: 'Andra' }],
  companies: [{ id: company, name: 'Exempel Energi', portal_name: 'Exempel Energi', status: 'active', created_at: dates.created_at }, { id: companyB, name: 'Beta Kraft', portal_name: 'Beta Kraft' }],
  customer_invoices: [{ ...owned, id: invoiceId, status: 'issued', issued_at: '2026-11-05T09:00:00Z', invoice_date: '2026-11-05', invoice_number: 'TEST-2026-12', period_start: '2026-10-01', period_end: '2026-10-31', due_date: '2026-11-30', amount_inc_vat: 1809.51, total_kwh: 910 }, { ...owned, id: paidId, status:'paid', issued_at: '2026-11-01T09:00:00Z', invoice_number:'TEST-BETALD', amount_inc_vat:712, paid_at:'2026-11-11', pdf_path:'synthetic/paid.pdf' }, { ...owned, id:'40000000-0000-4000-8000-0000000000d1', status:'draft', issued_at:null, invoice_number:'UTKAST-1', amount_inc_vat:99 }, { ...ownedB, id:'40000000-0000-4000-8000-0000000000b2', status:'issued', issued_at:'2026-11-06T09:00:00Z', invoice_number:'BETA-2026-11', amount_inc_vat:321 }],
  customer_invoice_lines: [{ ...owned, id: 'line', invoice_id: invoiceId, description: 'Elförbrukning', amount_inc_vat: 1809.51, amount_ex_vat: 1447.608, sort_order: 1 }],
  customer_sites: [{ ...owned, id: site, status: 'active', site_name: 'Min anläggning', street: 'Testgatan 1', postal_code: '12345', city: 'Exempelstad', facility_id: '735999999999999999' }],
  customer_contracts: [{ ...owned, id: contract, site_id: site, status: 'signed', contract_type: 'variable', contract_name: 'Rörligt elavtal', starts_at: '2026-12-01', signed_at: '2026-11-12' }],
  customer_info_requests: [1, 2, 3].map(n => ({ ...owned, id: `71000000-0000-4000-8000-00000000000${n}`, status: 'sent', request_type: 'grid_owner', ediel_message_id: `e0000000-0000-4000-8000-00000000000${n}` })).concat([{ ...owned, id: requestId, status: 'requested', request_type: 'facility_id', notes: 'Uppge anläggnings-ID för flytten.' }, { ...owned, id:'closed-request', status:'completed', request_type:'contact_information', notes:'Syntetisk stängd begäran.' }]),
  customer_portal_completions: [], customer_cases: [],
  ediel_messages: [1, 2, 3].map(n => ({ id: `e0000000-0000-4000-8000-00000000000${n}`, company_id: company, customer_id: customer, environment: 'test', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z01', status: 'sent', ...dates })),
  company_memberships: [{ id: 'cm000000-0000-4000-8000-0000000000aa', company_id: company, user_id: '30000000-0000-4000-8000-0000000000aa', membership_role: 'admin', status: 'active', invited_at: dates.created_at, accepted_at: dates.created_at }, { id: 'cm000000-0000-4000-8000-0000000000ab', company_id: company, user_id: '30000000-0000-4000-8000-0000000000ab', membership_role: 'member', status: 'active', invited_at: dates.created_at, accepted_at: dates.created_at }],
}
const users = {
  linked: { id: userId, email: 'linked@example.invalid', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {}, created_at: dates.created_at },
  beta: { id: userB, email: 'beta@example.invalid', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {}, created_at: dates.created_at },
  staff: { id: '30000000-0000-4000-8000-0000000000aa', email: 'staff@example.invalid', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {}, created_at: dates.created_at },
  reader: { id: '30000000-0000-4000-8000-0000000000ab', email: 'reader@example.invalid', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {}, created_at: dates.created_at },
  unlinked: { id: otherUserId, email: 'unlinked@example.invalid', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {}, created_at: dates.created_at },
}
const token = key => [Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'), Buffer.from(JSON.stringify({ sub: users[key].id, exp: Math.floor(Date.now()/1000)+3600, fixture: key })).toString('base64url'), 'synthetic'].join('.')
const rpc = { gridex_is_current_session_allowed: true, gridex_get_user_roles: [], gridex_portal_monthly_consumption_v1: [], ediel_require_invoice_file_copy_available_v1: null, canonical_authenticated_tenant_context: { authorized: false }, gridex_list_portal_billing_review_months_v1: [], gridex_portal_monthly_consumption_v2: [], gridex_read_supplier_switch_status_basis_v1: [], gridex_ediel_business_expectations_v1: [], gridex_ediel_metering_method_expectations_v1: [], gridex_portal_consumption_page_v1: { values: [], months: [{ month_key: '2026-11', total_kwh: 14, value_count: 400, is_complete: false, reason_codes: ['coverage_gap'] }, { month_key: '2026-10', total_kwh: 23, value_count: 2976, is_complete: true, reason_codes: [] }] } }
let failures = 0
const CONTROL = new Set(['select','limit','order','offset','or','and','on_conflict','columns'])
function field(row, key) {
  const m = key.match(/^([a-z_]+)->>?([a-z_]+)$/i)
  if (m) return row[m[1]]?.[m[2]]
  return row[key]
}
function match(row, key, value) {
  if (CONTROL.has(key)) return true
  const v = field(row, key)
  let neg = false
  if (value.startsWith('not.')) { neg = true; value = value.slice(4) }
  let ok = true
  const list = () => value.slice(value.indexOf('(')+1,-1).split(',').map(item=>item.replace(/^"|"$/g,''))
  if (value.startsWith('eq.')) ok = String(v) === value.slice(3)
  else if (value.startsWith('neq.')) ok = String(v) !== value.slice(4)
  else if (value.startsWith('in.(')) ok = list().includes(String(v))
  else if (value === 'is.null') ok = v === null || v === undefined
  else if (value.startsWith('gte.')) ok = v != null && String(v) >= value.slice(4)
  else if (value.startsWith('lte.')) ok = v != null && String(v) <= value.slice(4)
  else if (value.startsWith('gt.')) ok = v != null && String(v) > value.slice(3)
  else if (value.startsWith('lt.')) ok = v != null && String(v) < value.slice(3)
  return neg ? !ok : ok
}
function project(row, select) {
  if (!select || select === '*') return row
  const out = {}
  for (const raw of select.split(/,(?![^(]*\))/)) {
    const part = raw.trim(); if (!part) continue
    const embed = part.match(/^(?:(\w+):)?(\w+)(?:!\w+)?\((.*)\)$/)
    if (embed) {
      const [, alias, table, cols] = embed
      const fk = { companies: 'company_id', customers: 'customer_id', customer_sites: 'site_id', metering_points: 'metering_point_id' }[table]
      const target = fk ? (data[table] ?? []).find(other => other.id === row[fk]) : undefined
      out[alias ?? table] = target ? project(target, cols) : null
      continue
    }
    if (part.includes('(')) continue
    const [alias, expr] = part.includes(':') ? part.split(':') : [part.split('->').pop().replace(/^>/,''), part]
    const val = field(row, expr.replace(/::.*$/,''))
    out[alias] = val === undefined ? null : val
  }
  return out
}
const calls = {}
function splitTop(text) {
  const out = []; let depth = 0, cur = '', q = false
  for (const ch of text) {
    if (ch === '"') q = !q
    if (!q && ch === '(') depth++
    if (!q && ch === ')') depth--
    if (!q && depth === 0 && ch === ',') { out.push(cur); cur = ''; continue }
    cur += ch
  }
  if (cur) out.push(cur)
  return out
}
function logic(row, expr) {
  const m = expr.match(/^(and|or)\((.*)\)$/)
  if (m) {
    const parts = splitTop(m[2])
    return m[1] === 'and' ? parts.every(p => logic(row, p)) : parts.some(p => logic(row, p))
  }
  const dot = expr.indexOf('.')
  const key = expr.slice(0, dot)
  const value = expr.slice(dot + 1).replace(/^(\w+)\."(.*)"$/, '$1.$2')
  return match(row, key, value)
}
function order(rows, spec) {
  if (!spec) return rows
  const keys = spec.split(',').map(k => { const [c, d, n] = k.split('.'); return { c, desc: d === 'desc', nullsFirst: n === 'nullsfirst' } })
  return [...rows].sort((a, b) => {
    for (const { c, desc, nullsFirst } of keys) {
      const x = field(a, c) ?? null, y = field(b, c) ?? null
      if (x === y) continue
      if (x === null) return nullsFirst ? -1 : 1
      if (y === null) return nullsFirst ? 1 : -1
      const r = String(x) < String(y) ? -1 : 1
      return desc ? -r : r
    }
    return 0
  })
}
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  const send = (value, status=200) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(value))
  }
  let body = ''
  for await (const chunk of req) body += chunk
  const key0 = req.method + ' ' + url.pathname; calls[key0] = (calls[key0] ?? 0) + 1
  if (url.pathname === '/fixture/calls') return send(calls)
  if (url.pathname === '/fixture/reset-calls') { for (const k of Object.keys(calls)) delete calls[k]; return send({}) }
  if (url.pathname === '/fixture/counts') return send({
    completions:data.customer_portal_completions.length, cases:data.customer_cases.length,
    linked:data.customer_portal_completions.filter(row=>row.linked_case_id).length, failures,
  })
  if (url.pathname === '/auth/v1/token') {
    const email = JSON.parse(body).email
    const key = email?.split('@')[0]
    if (!users[key]) return send({ code:'invalid_credentials', msg:'Invalid login credentials' },400)
    return send({ access_token: token(key), refresh_token: 'synthetic-refresh', token_type:'bearer', expires_in:3600, user:users[key] })
  }
  if (url.pathname === '/auth/v1/user') {
    const payload = req.headers.authorization?.split('.')[1]
    if (!payload) return send({ message: 'No synthetic user' },401)
    try { return send(users[JSON.parse(Buffer.from(payload,'base64url')).fixture] || null) } catch { return send(null,401) }
  }
  if (url.pathname === '/auth/v1/logout') { res.writeHead(204); return res.end() }
  if (url.pathname.startsWith('/rest/v1/rpc/')) {
    const name = url.pathname.split('/').at(-1)
    if (!(name in rpc)) console.log('UNSUPPORTED RPC', name)
    const who = (() => { try { return JSON.parse(Buffer.from(req.headers.authorization?.split('.')[1] ?? '', 'base64url')).fixture } catch { return null } })()
    if (name === 'canonical_authenticated_tenant_context' && who === 'reader') return send({
      authorized: true, user_id: users.reader.id, user_email: users.reader.email, is_platform_admin: false,
      selected_company_id: company, roles: [{ role_key: 'customer_service_reader', company_id: company }],
      permissions: ['customers.read'],
    })
    if (name === 'canonical_authenticated_tenant_context' && who === 'staff') return send({
      authorized: true, user_id: users.staff.id, user_email: users.staff.email, is_platform_admin: false,
      selected_company_id: company, roles: [{ role_key: 'company_admin', company_id: company }],
      permissions: ['customers.read', 'customers.write', 'contracts.read', 'billing_underlay.read', 'cases.read', 'cases.write', 'ediel.read', 'metering.read', 'communication.read'],
    })
    return send(typeof rpc[name] === 'function' ? rpc[name](body ? JSON.parse(body) : {}) : rpc[name] ?? null)
  }
  if (req.method === 'POST' && url.pathname.startsWith('/rest/v1/') && !url.pathname.startsWith('/rest/v1/rpc/')) {
    const table = url.pathname.split('/').at(-1)
    const item = JSON.parse(body)
    if (table === 'customer_cases' && item.metadata?.payload?.message === 'Syntetisk uppgift vid avbrott' && failures === 0) {
      failures++
      return send({code:'XX000',message:'Synthetic failure during case write'},500)
    }
    const saved = {...item, ...dates, id:require('node:crypto').randomUUID()}
    ;(data[table] ??= []).push(saved)
    return send(req.headers.accept?.includes('vnd.pgrst.object') ? {id:saved.id} : [{id:saved.id}],201)
  }
  if (req.method === 'PATCH' && url.pathname === '/rest/v1/customer_portal_completions') {
    const update = JSON.parse(body)
    for (const row of data.customer_portal_completions) {
      if ([...url.searchParams].every(([key,value])=>match(row,key,value))) Object.assign(row,update)
    }
    return send(null)
  }
  if (url.pathname.startsWith('/rest/v1/') && (req.method==='GET' || req.method==='HEAD')) {
    const table = url.pathname.split('/').at(-1)
    const all = order((data[table] ?? []).filter(row => [...url.searchParams].every(([key,value]) => key === 'or' ? logic(row, 'or' + value) : key === 'and' ? logic(row, 'and' + value) : match(row,key,value))), url.searchParams.get('order'))
    const rows = all.slice(0,Number(url.searchParams.get('limit') ?? 100)).map(row => project(row, url.searchParams.get('select')))
    res.setHeader('content-range', `0-${Math.max(rows.length-1,0)}/${all.length}`)
    if (req.method === 'HEAD') { res.writeHead(200); return res.end() }
    return send(req.headers.accept?.includes('vnd.pgrst.object') ? rows[0] ?? null : rows)
  }
  console.log('UNSUPPORTED', req.method, url.pathname)
  send({message:'Synthetic boundary for this request not implemented'},501)
}).listen(18783,'127.0.0.1')
module.exports = { data, rpc }
