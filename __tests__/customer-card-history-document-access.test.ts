// masterplan: AVT-086
// Kundkortets dokumentväg skiljer förhandsvisning, utfärdad länk, verifierad
// nedladdning och utlämnad kopia. Varje steg loggas med aktör, syfte, filversion,
// kanal och utfall (minsta personuppgifter). En utgången länk eller en avbruten
// nedladdning är aldrig ett genomfört utlämnande.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  documents: [] as Row[],
  audits: [] as Row[],
  signed: [] as Array<{ path: string; expiresIn: unknown; download: unknown }>,
  bytes: new Map<string, Uint8Array>(),
  downloads: [] as string[],
  auditFails: false,
  guard: null as null | { userId: string; companyId: string; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  tenantRead: vi.fn(),
}))

vi.mock('server-only', () => ({}))
// Skyddade kunder prövas i r443-sviterna; kunden här är inte skyddad.
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<object>(), protectedCustomerAccess: async () => 'none' }))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.guard, response: null }),
}))
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/tenant/scope')>(),
  assertTenantUserCanReadCompany: io.tenantRead,
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-unit-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: transport },
    }),
  }
})

const companyA = '31000000-0000-4000-8000-00000000000a'
const companyB = '31000000-0000-4000-8000-00000000000b'
const customerA = '31000000-0000-4000-8000-0000000000a1'
const documentId = '31000000-0000-4000-8000-0000000000d1'
const path = `companies/${companyA}/customers/${customerA}/authorizations/avtal.pdf`
const content = new TextEncoder().encode('%PDF-1.7 synthetic locked original '.repeat(4000))
const sha = createHash('sha256').update(content).digest('hex')

async function transport(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const method = init?.method ?? 'GET'
  const sign = /^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/.exec(url.pathname)
  if (sign && method === 'POST') {
    const body = JSON.parse(String(init?.body ?? '{}')) as Row
    io.signed.push({ path: decodeURIComponent(sign[2]), expiresIn: body.expiresIn, download: url.searchParams.get('download') })
    return Response.json({ signedURL: `/object/sign/${sign[1]}/${sign[2]}?token=synthetic` })
  }
  const object = /^\/storage\/v1\/object\/(?:authenticated\/)?([^/]+)\/(.+)$/.exec(url.pathname)
  if (object && method === 'GET') {
    const name = decodeURIComponent(object[2])
    io.downloads.push(name)
    const bytes = io.bytes.get(name)
    return bytes ? new Response(new Blob([new Uint8Array(bytes)]), { headers: { 'content-type': 'application/pdf' } }) : Response.json({ error: 'not_found' }, { status: 404 })
  }
  const table = url.pathname.split('/').at(-1)
  if (table === 'audit_logs' && method === 'POST') {
    if (io.auditFails) return Response.json({ message: 'audit down', code: 'XX000' }, { status: 500 })
    const rows = JSON.parse(String(init?.body ?? '[]')) as Row | Row[]
    io.audits.push(...(Array.isArray(rows) ? rows : [rows]))
    return new Response(null, { status: 201 })
  }
  if (table === 'customer_authorization_documents' && method === 'GET') {
    const rows = io.documents.filter(row => [...url.searchParams].every(([column, expression]) =>
      ['select', 'limit'].includes(column) || (expression.startsWith('eq.') && String(row[column]) === expression.slice(3))))
    return Response.json(rows)
  }
  throw new Error(`Unexpected synthetic request: ${method} ${url.pathname}`)
}

function actAs(companyId: string, permissions = ['documents.read', 'customers.read']) {
  io.guard = { userId: `staff-of-${companyId.slice(-1)}`, companyId, roles: ['admin'], permissions, isPlatformAdmin: false }
}

async function call(query: string) {
  const { GET } = await import('@/app/api/admin/customer-documents/[documentId]/route')
  return GET(new NextRequest(`https://ops.example.test/api/admin/customer-documents/${documentId}${query}`), { params: Promise.resolve({ documentId }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.tenantRead.mockResolvedValue(undefined)
  io.audits = []
  io.signed = []
  io.downloads = []
  io.auditFails = false
  io.bytes = new Map([[path, content]])
  io.documents = [{
    id: documentId, company_id: companyA, customer_id: customerA, storage_bucket: 'customer-documents', file_path: path,
    file_name: 'Avtal Anna Andersson.pdf', mime_type: 'application/pdf', file_checksum: sha, status: 'active', updated_at: '2026-12-18T09:00:00.000Z',
  }]
})

const events = () => io.audits.map(row => [row.action, (row.metadata as Row).outcome])

describe('förhandsvisning och utfärdad länk är inte ett utlämnande', () => {
  it('förhandsvisning ger en kortlivad länk och loggas som förhandsvisning med filversion', async () => {
    actAs(companyA)
    const response = await call('')
    expect(response.status).toBe(307)
    expect(io.signed).toEqual([{ path, expiresIn: 60, download: null }])
    expect(io.audits).toEqual([expect.objectContaining({
      company_id: companyA, actor_user_id: 'staff-of-a', entity_type: 'customer_authorization_document', entity_id: documentId,
      action: 'customer_document.preview_link_issued',
      metadata: expect.objectContaining({ access: 'preview', outcome: 'link_issued', fileSha256: sha, documentVersion: '2026-12-18T09:00:00.000Z', handedOut: false }),
    })])
    // Minsta personuppgifter: varken filnamn eller sökväg i loggen.
    expect(JSON.stringify(io.audits)).not.toContain('Anna')
    expect(JSON.stringify(io.audits)).not.toContain(path)
  })

  it('en nedladdningslänk loggas med utgångstid och räknas inte som utlämnad kopia', async () => {
    actAs(companyA)
    const response = await call('?mode=download')
    expect(response.status).toBe(307)
    expect(events()).toEqual([['customer_document.download_link_issued', 'link_issued']])
    const metadata = io.audits[0].metadata as Row
    expect(metadata.handedOut).toBe(false)
    expect(Date.parse(String(metadata.linkExpiresAt))).toBeGreaterThan(Date.now())
  })
})

describe('verifierad nedladdning', () => {
  it('strömmar exakt den låsta filen och loggar start och genomförd nedladdning med kontrollsumma', async () => {
    actAs(companyA)
    const response = await call('?mode=verified')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(response.headers.get('content-disposition')).toContain('attachment')
    const body = new Uint8Array(await response.arrayBuffer())
    expect(createHash('sha256').update(body).digest('hex')).toBe(sha)
    expect(io.signed).toEqual([])
    expect(events()).toEqual([
      ['customer_document.verified_download_started', 'started'],
      ['customer_document.verified_download_completed', 'completed'],
    ])
    expect(io.audits[1].metadata).toEqual(expect.objectContaining({ fileSha256: sha, sizeBytes: content.byteLength, handedOut: false }))
  })

  it('en avbruten nedladdning loggas som avbruten och aldrig som genomförd', async () => {
    actAs(companyA)
    const response = await call('?mode=verified')
    const reader = response.body!.getReader()
    await reader.read()
    await reader.cancel('client went away')
    expect(events()).toEqual([
      ['customer_document.verified_download_started', 'started'],
      ['customer_document.verified_download_aborted', 'aborted'],
    ])
  })

  it('en fil som inte stämmer med den låsta kontrollsumman lämnas inte ut', async () => {
    actAs(companyA)
    io.bytes.set(path, new TextEncoder().encode('%PDF changed afterwards'))
    const response = await call('?mode=verified')
    expect(response.status).toBe(409)
    expect(events()).toEqual([['customer_document.verified_download_rejected', 'checksum_mismatch']])
  })

  it('ett dokument utan låst kontrollsumma kan inte verifieras', async () => {
    actAs(companyA)
    io.documents[0].file_checksum = null
    const response = await call('?mode=verified')
    expect(response.status).toBe(409)
    expect(io.downloads).toEqual([])
  })

  it('utan revisionslogg lämnas inga filbytes ut', async () => {
    actAs(companyA)
    io.auditFails = true
    const response = await call('?mode=verified')
    expect(response.status).toBe(500)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(response.headers.get('content-disposition')).toBeNull()
  })
})

describe('utlämnad kopia', () => {
  it('kräver syfte och kanal', async () => {
    actAs(companyA)
    expect((await call('?mode=handout')).status).toBe(400)
    expect((await call('?mode=handout&purpose=customer_request&channel=carrier_pigeon')).status).toBe(400)
    expect(io.downloads).toEqual([])
    expect(io.audits).toEqual([])
  })

  it('loggar aktör, syfte, kanal, filversion och genomfört utlämnande först när hela filen lämnats', async () => {
    actAs(companyA)
    const response = await call('?mode=handout&purpose=customer_request&channel=email')
    expect(response.status).toBe(200)
    await response.arrayBuffer()
    expect(events()).toEqual([
      ['customer_document.copy_handout_started', 'started'],
      ['customer_document.copy_handout_completed', 'completed'],
    ])
    expect(io.audits[1]).toEqual(expect.objectContaining({
      actor_user_id: 'staff-of-a', company_id: companyA,
      metadata: expect.objectContaining({ access: 'handout', purpose: 'customer_request', channel: 'email', fileSha256: sha,
        documentVersion: '2026-12-18T09:00:00.000Z', documentStatus: 'active', handedOut: true }),
    }))
  })

  it('en avbruten kopia är inte utlämnad', async () => {
    actAs(companyA)
    // A third-party purpose also needs a valid fullmakt (customer-document-handout-poa-validity.test.ts).
    const response = await call('?mode=handout&purpose=internal_review&channel=postal')
    await response.body!.cancel()
    expect(events()).toEqual([
      ['customer_document.copy_handout_started', 'started'],
      ['customer_document.copy_handout_aborted', 'aborted'],
    ])
    expect(io.audits.some(row => (row.metadata as Row).handedOut === true)).toBe(false)
  })

  it('kräver aktuell dokumentbehörighet, inte bara kundläsning', async () => {
    actAs(companyA, ['customers.read'])
    const response = await call('?mode=handout&purpose=customer_request&channel=email')
    expect(response.status).toBe(403)
    expect(io.downloads).toEqual([])
    expect(io.audits).toEqual([])
  })

  it('ett annat bolag får varken länk, bytes eller logg', async () => {
    actAs(companyB)
    for (const query of ['', '?mode=download', '?mode=verified', '?mode=handout&purpose=customer_request&channel=email']) {
      expect((await call(query)).status).toBe(403)
    }
    expect(io.signed).toEqual([])
    expect(io.downloads).toEqual([])
    expect(io.audits).toEqual([])
  })
})
