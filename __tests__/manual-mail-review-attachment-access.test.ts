import { createHash } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
const { access, from, maybeSingle, rpc } = vi.hoisted(() => ({ access: vi.fn(), from: vi.fn(), maybeSingle: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: access, jsonError: (error: string, status: number) => Response.json({ error }, { status }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from, rpc } }))
import { GET } from '@/app/api/admin/mail-review/[id]/attachments/[part]/route'
const actor = '22222222-2222-4222-8222-222222222222'
const insert = vi.fn(), select = vi.fn()
const id = '11111111-1111-4111-8111-111111111111'
const bytes = Buffer.from('<script>unsafe()</script>')
const attachment = () => ({ mimePart: 4, filename: 'a\r\nX-Evil: yes.html', contentType: 'text/html', sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), contentBase64: bytes.toString('base64') })
const run = () => GET(new Request('https://example.test'), { params: Promise.resolve({ id, part: '4' }) })
beforeEach(() => {
  vi.clearAllMocks(); access.mockResolvedValue({ guard: { isPlatformAdmin: true, userId: actor, companyId: id } })
  const q = { select: select.mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle }
  insert.mockReset().mockResolvedValue({ error: null })
  from.mockImplementation(table => table === 'audit_logs' ? { insert } : q)
  maybeSingle.mockResolvedValue({ data: { id, company_id: null }, error: null })
  rpc.mockReset().mockResolvedValue({ data: [attachment()], error: null })
})
it('denies tenant admins before querying attachment bytes and records only the refusal', async () => {
  access.mockResolvedValue({ guard: { isPlatformAdmin: false, userId: actor, companyId: id } })
  expect((await run()).status).toBe(403); expect(from.mock.calls).toEqual([['audit_logs']])
  expect(insert.mock.calls).toEqual([[{ actor_user_id: actor, company_id: id, entity_type: 'manual_inbound_message', entity_id: id,
    action: 'access_denied', metadata: { operation: 'read', reason: 'platform_admin_required' } }]])
})
it('keeps the refusal when its audit row cannot be written', async () => {
  const silent = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  access.mockResolvedValue({ guard: { isPlatformAdmin: false, userId: actor, companyId: id } })
  insert.mockRejectedValueOnce(new Error('internal audit issue'))
  const response = await run()
  expect(response.status).toBe(403); expect(await response.text()).not.toContain('internal audit issue')
  silent.mockRestore()
})
it('returns verified original bytes only as a private sandboxed download', async () => {
  const response = await run()
  expect(response.status).toBe(200); expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes)
  expect(response.headers.get('content-disposition')).toContain('attachment;')
  expect(response.headers.get('content-disposition')).not.toMatch(/[\r\n]/)
  expect(response.headers.get('content-security-policy')).toContain('sandbox')
  expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  expect(response.headers.get('cache-control')).toBe('private, no-store')
})
it.each(['hash','size','base64','duplicate'])('rejects corrupt original %s', async problem => {
  const a = attachment()
  if (problem === 'hash') a.sha256 = '0'.repeat(64)
  if (problem === 'size') a.sizeBytes += 1
  if (problem === 'base64') a.contentBase64 = '!!!'
  rpc.mockResolvedValue({ data: problem === 'duplicate' ? [a,a] : [a], error: null })
  expect((await run()).status).toBe(422)
  expect(insert).not.toHaveBeenCalled()
})
it('records only the original and selected part under the authenticated platform reviewer', async () => {
  expect((await run()).status).toBe(200)
  expect(insert.mock.calls).toEqual([[{
    actor_user_id: actor, company_id: null, entity_type: 'manual_inbound_message', entity_id: id,
    action: 'mail_review_attachment_access_authorized', metadata: { mimePart: 4 },
  }]])
})
it('refuses access without a reviewer identity before reading the mail', async () => {
  access.mockResolvedValue({ guard: { isPlatformAdmin: true } })
  expect((await run()).status).toBe(403)
  expect(from).not.toHaveBeenCalled()
})
it.each(['error', 'exception'])('never returns bytes or internal details on audit %s', async mode => {
  const error = new Error('internal audit issue')
  if (mode === 'error') insert.mockResolvedValueOnce({ error })
  else insert.mockRejectedValueOnce(error)
  const response = await run()
  expect(response.status).toBe(503)
  expect(await response.text()).not.toContain(error.message)
})

it('läser bara den valda bilagan ur brevet, för det bolag som behörigheten prövades mot', async () => {
  expect((await run()).status).toBe(200)
  expect(select.mock.calls).toEqual([['id,company_id']])
  expect(rpc.mock.calls).toEqual([['gridex_manual_mail_original_part_v1', { p_message_id: id, p_mime_part: 4, p_company_id: null }]])
})
it.each([[null, 500], [[], 404]])('lämnar inget och loggar ingen åtkomst när bilagan inte gick att läsa: %j', async (data, status) => {
  rpc.mockResolvedValue({ data, error: null })
  expect((await run()).status).toBe(status)
  expect(insert).not.toHaveBeenCalled()
})
