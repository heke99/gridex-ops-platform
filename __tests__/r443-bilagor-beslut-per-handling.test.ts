// r443: PROV.A05
// Rad 208: ett mejl med fullmakter för två bolag. Granskaren beslutar om varje handling för
// sig, varje bolag får bara sin egen fil och inget bolag når råbrevet. Riktig MIME-tolkning,
// granskningssida, server action, rutter, vakter, klienter, databasfunktioner och RLS ur
// supabase/schema.sql plus framåtmigreringen i PGlite. Endast syntetiska data.
import { readFileSync } from 'node:fs'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseMimeSource } from '@/lib/inbound-mail/manualMailboxPoller'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { selectAs } from './helpers/twoTenantNativeSql'
import { applyForwardMigration } from './helpers/forwardMigration'
import { applyProtectedCustomerRegister } from './helpers/protectedCustomerRegister'

const MIGRATION = readFileSync('supabase/migrations/20261223400100_manual_mail_attachment_decisions.sql', 'utf8')
const stack = createNativeRestStack()
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))

const id = (n: number) => `a0500000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(1), companyB = id(2), closed = id(3), adminA = id(11), adminB = id(12), clerkA = id(13), reviewer = id(14)
const roleAdmin = id(21), roleClerk = id(22), mail = id(31), owned = id(32)
const documents = { A: '%PDF-1.7 Fullmakt bolag A', B: '%PDF-1.7 Fullmakt bolag B', other: '%PDF-1.7 Bilaga som inte rör något bolag' }
const raw = ['From: avsandare@example.invalid', 'Subject: Fullmakter', 'Content-Type: multipart/mixed; boundary="m"', '',
  '--m', 'Content-Type: text/plain', '', 'Hemlig brevtext om båda bolagen', ...Object.values(documents).flatMap(content => [
    '--m', 'Content-Type: application/pdf', 'Content-Disposition: attachment; filename="mandat.pdf"', 'Content-Transfer-Encoding: base64', '', Buffer.from(content).toString('base64'),
  ]), '--m--', ''].join('\r\n')
type Attachment = { mimePart: number; sha256: string; filename: string; contentBase64: string }
const attachments = parseMimeSource(Buffer.from(raw)).attachments as Attachment[]
const part = (content: string) => attachments.find(a => Buffer.from(a.contentBase64, 'base64').toString() === content)!

let action: typeof import('@/app/admin/mail-review/[id]/actions').decideMailAttachmentAction
let Page: typeof import('@/app/admin/mail-review/[id]/page').default
let PoaPage: typeof import('@/app/admin/powers-of-attorney/page').default
let assignedGET: typeof import('@/app/api/admin/assigned-mail-documents/[decisionId]/route').GET
let rawPartGET: typeof import('@/app/api/admin/mail-review/[id]/attachments/[part]/route').GET

beforeAll(async () => {
  await stack.start(async db => {
    await applyForwardMigration(db, '20261223400100_manual_mail_attachment_decisions')
    // Omkörning är tillåten. Den rullas tillbaka, så att senare migreringars kroppar i schema.sql står kvar.
    await db.exec('begin'); await db.exec(MIGRATION); await db.exec('rollback')
    // R19: en bilaga är begränsad tills kunden är kopplad. Samma läsfunktioner som i drift.
    await applyProtectedCustomerRegister(db, ['20261223400100'])
    await applyForwardMigration(db, '20270120679278_manual_mail_controlled_open.sql')
    await applyForwardMigration(db, '20270120679950_manual_mail_original_part')
    await db.exec(`set session_replication_role = replica;
insert into public.companies(id, name, status, lifecycle_status, is_active) values ('${companyA}', 'Bolag Alfa', 'active', 'active', true), ('${companyB}', 'Bolag Beta', 'active', 'active', true), ('${closed}', 'Stängt bolag', 'closed', 'closed', false);
insert into auth.users(id, email_confirmed_at) select u::uuid, now() from unnest(array['${adminA}','${adminB}','${clerkA}','${reviewer}']) u;
insert into public.user_profiles(id, user_status) select u::uuid, 'active' from unnest(array['${adminA}','${adminB}','${clerkA}','${reviewer}']) u;
insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) values
  ('${companyA}', '${adminA}', 'admin', 'active', true, now()), ('${companyB}', '${adminB}', 'admin', 'active', true, now()), ('${companyA}', '${clerkA}', 'member', 'active', true, now());
insert into public.admin_users(user_id, role, is_active) values ('${reviewer}', 'platform_admin', true);
insert into public.roles(id, key, name, scope) values ('${roleAdmin}', 'company_admin', 'Bolagsadmin', 'company'), ('${roleClerk}', 'syntetisk_kontorist', 'Kontorist', 'company');
insert into public.permissions(key, name, is_active) select k, k, true from unnest(array['documents.read','poa.read','metering.read']) k on conflict do nothing;
insert into public.role_permissions(role_id, role_key, permission_id, permission_key) select r.id, r.key, p.id, p.key from public.roles r
  join public.permissions p on (r.key, p.key) in (('company_admin','documents.read'),('company_admin','poa.read'),('syntetisk_kontorist','metering.read'));
insert into public.user_roles(user_id, company_id, role, role_id) values ('${adminA}', '${companyA}', 'company_admin', '${roleAdmin}'),
  ('${adminB}', '${companyB}', 'company_admin', '${roleAdmin}'), ('${clerkA}', '${companyA}', 'syntetisk_kontorist', '${roleClerk}');
insert into public.customers(company_id, customer_type, status, customer_number) values ('${companyA}', 'private', 'active', 'K-1'), ('${companyB}', 'private', 'active', 'K-1');
set session_replication_role = origin;`)
  })
  ;({ decideMailAttachmentAction: action } = await import('@/app/admin/mail-review/[id]/actions'))
  Page = (await import('@/app/admin/mail-review/[id]/page')).default
  PoaPage = (await import('@/app/admin/powers-of-attorney/page')).default
  ;({ GET: assignedGET } = await import('@/app/api/admin/assigned-mail-documents/[decisionId]/route'))
  ;({ GET: rawPartGET } = await import('@/app/api/admin/mail-review/[id]/attachments/[part]/route'))
}, 600_000)
afterAll(async () => { await stack.stop() })
beforeEach(async () => {
  stack.unsupported.length = 0
  await stack.db().exec(`set session_replication_role = replica; delete from public.manual_inbound_attachment_decisions; delete from public.manual_inbound_messages; delete from public.audit_logs; set session_replication_role = origin`)
  await stack.db().query(`insert into public.manual_inbound_messages(id, company_id, mailbox, from_email, subject, body_text, provider_message_id, resolution_status, processing_state, attachments)
    values ($1, null, 'gemensam', 'avsandare@example.invalid', 'Fullmakter', 'Hemlig brevtext om båda bolagen', 'm1', 'ambiguous', 'needs_review', $3::jsonb),
           ($2, $4, 'gemensam', 'avsandare@example.invalid', 'Ett bolag', 'Text', 'm2', 'matched', 'needs_review', $3::jsonb)`, [mail, owned, JSON.stringify(attachments), companyA])
})

type Decision = { id: string; mime_part: number; company_id: string | null; decision: string; reason: string; decided_by: string; superseded_at: string | null; superseded_by: string | null }
const decisions = async () => (await stack.db().query<Decision>('select * from public.manual_inbound_attachment_decisions order by decided_at, id')).rows
const current = async (content: string) => (await decisions()).find(row => row.mime_part === part(content).mimePart && !row.superseded_at)
const log = async (name: string) => (await stack.db().query<{ company_id: string | null; actor_user_id: string; entity_id: string; metadata: Record<string, unknown> }>(
  'select company_id, actor_user_id, entity_id, metadata from public.audit_logs where action = $1 order by created_at, id', [name])).rows
async function decide(content: string, company: string, over: Record<string, string> = {}) {
  stack.signIn(reviewer)
  const form = new FormData()
  for (const [key, value] of Object.entries({ message_id: mail, mime_part: String(part(content).mimePart), sha256: part(content).sha256, company,
    reason: 'Organisationsnumret i fullmakten', expected_decision_id: (await current(content))?.id ?? '', ...over })) form.set(key, value)
  const result = await action(null, form)
  // Granskaren kopplar kunden direkt. Vad som gäller innan dess prövas i ediel-r443-protected-review-followup.test.ts.
  if (result.ok && company !== 'central') await stack.db().query(`select public.gridex_link_mail_attachment_customer_v1($1, $2, 'K-1')`, [reviewer, (await current(content))!.id])
  return result
}
const download = (decisionId: string) => assignedGET(new Request('https://ops.example.test/d'), { params: Promise.resolve({ decisionId }) })
const rawPart = (mimePart: unknown) => rawPartGET(new Request('https://ops.example.test/r'), { params: Promise.resolve({ id: mail, part: String(mimePart) }) })
/** Fullmaktssidan som bolaget ser den, med avsnittet för tilldelade handlingar. */
async function companyPage() {
  const html = renderToStaticMarkup(await resolve(await PoaPage({ searchParams: Promise.resolve({}) })))
  return { html, links: [...html.matchAll(/href="\/api\/admin\/assigned-mail-documents\/([^"]+)"/g)].map(match => match[1]) }
}
/** Kör asynkrona serverkomponenter i trädet, som Next gör, innan HTML skapas. */
async function resolve(node: unknown): Promise<ReactElement> {
  if (Array.isArray(node)) return await Promise.all(node.map(resolve)) as unknown as ReactElement
  if (!node || typeof node !== 'object' || !('props' in node)) return node as ReactElement
  const element = node as ReactElement<{ children?: unknown }>
  if (typeof element.type === 'function' && element.type.constructor.name === 'AsyncFunction') return resolve(await (element.type as (props: unknown) => Promise<unknown>)(element.props))
  const { cloneElement } = await import('react')
  return element.props.children === undefined ? element : cloneElement(element, undefined, await resolve(element.props.children))
}

const openLetter = async (userId: string, message: string, company: string | null, mimePart: number | null = null) => {
  const result = await selectAs(stack.db(), { role: 'authenticated', userId },
    'select public.gridex_read_manual_mail_v1($1,$2,$3) as letter', [message, company, mimePart])
  expect(result.error).toBeNull()
  return (result.data as { letter: unknown }[])[0].letter
}

describe('A05 separata beslut per handling', { timeout: 30_000 }, () => {
  it('två bolag får var sin fil och en hålls centralt; varje beslut sparas och loggas för sig', async () => {
    expect(attachments).toHaveLength(3)
    expect(new Set(attachments.map(a => a.filename))).toEqual(new Set(['mandat.pdf']))
    expect(await decide(documents.A, companyA)).toEqual({ ok: true, message: 'Bilagan är tilldelad bolaget.' })
    expect(await decide(documents.B, companyB)).toEqual({ ok: true, message: 'Bilagan är tilldelad bolaget.' })
    expect(await decide(documents.other, 'central')).toEqual({ ok: true, message: 'Bilagan hålls centralt.' })
    expect((await decisions()).map(row => [row.mime_part, row.decision, row.company_id, row.decided_by, row.reason])).toEqual([
      [part(documents.A).mimePart, 'assigned', companyA, reviewer, 'Organisationsnumret i fullmakten'], [part(documents.B).mimePart, 'assigned', companyB, reviewer, 'Organisationsnumret i fullmakten'],
      [part(documents.other).mimePart, 'kept_central', null, reviewer, 'Organisationsnumret i fullmakten']])
    const logged = [...await log('mail_attachment_decision.assigned'), ...await log('mail_attachment_decision.kept_central')]
    expect(logged.map(row => [row.company_id, row.actor_user_id, row.metadata.mime_part, row.metadata.sha256])).toEqual(
      ([[companyA, documents.A], [companyB, documents.B], [null, documents.other]] as const).map(([company, content]) => [company, reviewer, part(content).mimePart, part(content).sha256]))
    // Brevet självt är fortfarande centralt.
    expect((await stack.db().query('select company_id from public.manual_inbound_messages where id = $1', [mail])).rows).toEqual([{ company_id: null }])
    expect(stack.unsupported).toEqual([])
  })

  it('varje bolag hittar och hämtar bara sin egen fil; den andras fil och råbrevet nekas och loggas', async () => {
    await decide(documents.A, companyA); await decide(documents.B, companyB); await decide(documents.other, 'central')
    const ids = { A: (await current(documents.A))!.id, B: (await current(documents.B))!.id, other: (await current(documents.other))!.id }
    for (const [user, company, own, foreign, content] of [[adminA, companyA, ids.A, ids.B, documents.A], [adminB, companyB, ids.B, ids.A, documents.B]]) {
      stack.signIn(user, company)
      const page = await companyPage()
      expect(page.html).toContain('Handlingar från den gemensamma inkorgen')
      expect(page.links).toEqual([own])
      for (const secret of ['Hemlig brevtext', 'avsandare@example.invalid', 'Organisationsnumret', company === companyA ? 'Bolag Beta' : 'Bolag Alfa']) expect(page.html).not.toContain(secret)
      const file = await download(own)
      expect(file.status).toBe(200)
      expect(await file.text()).toBe(content)
      expect(file.headers.get('content-disposition')).toBe('attachment; filename="mandat.pdf"')
      expect(file.headers.get('cache-control')).toBe('private, no-store')
      for (const refused of [foreign, ids.other]) {
        const response = await download(refused)
        expect(response.status).toBe(403)
        expect(await response.json()).toEqual({ error: 'Handlingen är inte tilldelad ert bolag eller kunde inte verifieras.' })
      }
      // Råbrevet och dess delar, även den egna, nås inte den centrala vägen.
      for (const a of attachments) expect((await rawPart(a.mimePart)).status).toBe(403)
      const client = await createSupabaseServerClient()
      expect((await client.from('manual_inbound_messages').select('id').eq('id', mail)).data).toEqual([])
    }
    expect((await log('mail_attachment_company_access_authorized')).map(row => [row.company_id, row.actor_user_id, row.entity_id])).toEqual([[companyA, adminA, ids.A], [companyB, adminB, ids.B]])
    const refusals = await log('access_denied')
    expect(refusals.filter(row => row.metadata.reason === 'mail_attachment_not_assigned').map(row => [row.company_id, row.entity_id])).toEqual(
      [[companyA, ids.B], [companyA, ids.other], [companyB, ids.A], [companyB, ids.other]])
    expect(refusals.filter(row => row.metadata.reason === 'platform_admin_required')).toHaveLength(6)
    expect(stack.unsupported).toEqual([])
  })

  it('utan dokumentbehörighet syns och hämtas inget, och ett bolag kan inte fatta beslut', async () => {
    await decide(documents.A, companyA)
    const decision = (await current(documents.A))!
    stack.signIn(clerkA, companyA)
    expect((await download(decision.id)).status).toBe(403)
    stack.signIn(adminA, companyA)
    const form = new FormData()
    for (const [key, value] of Object.entries({ message_id: mail, mime_part: String(part(documents.B).mimePart), sha256: part(documents.B).sha256, company: companyA, reason: 'Vi vill ha den' })) form.set(key, value)
    await expect(action(null, form)).rejects.toThrow('Endast platform admin')
    // Samma skydd i databasen, även om aktören skulle skickas dit.
    await expect(stack.db().query('select public.gridex_decide_manual_mail_attachment_v1($1,$2,$3,$4,$5,$6,$7,null)',
      [adminA, mail, part(documents.B).mimePart, part(documents.B).sha256, 'assigned', companyA, 'Vi vill ha den'])).rejects.toThrow('mail_attachment_decision_forbidden')
    await expect(stack.db().query('select public.gridex_list_manual_mail_attachment_decisions_v1($1,$2)', [adminA, mail])).rejects.toThrow('mail_attachment_decision_forbidden')
    expect(await decisions()).toHaveLength(1)
  })

  it('ett ändrat beslut flyttar läsrätten direkt, behåller historiken och kräver att granskaren såg det gällande beslutet', async () => {
    await decide(documents.A, companyB)
    const wrong = (await current(documents.A))!
    stack.signIn(adminB, companyB)
    expect((await download(wrong.id)).status).toBe(200)
    // En sida som öppnades före beslutet får inte skriva över det.
    expect(await decide(documents.A, companyA, { expected_decision_id: '' })).toEqual({ ok: false, message: 'Någon annan har beslutat om bilagan. Ladda om sidan och granska beslutet.' })
    expect((await decide(documents.A, companyA, { reason: 'Rättat: org.nr tillhör bolag A' })).ok).toBe(true)
    const right = (await current(documents.A))!
    expect((await decisions()).map(row => [row.id, row.company_id, row.superseded_by])).toEqual([[wrong.id, companyB, reviewer], [right.id, companyA, null]])
    stack.signIn(adminB, companyB)
    expect((await companyPage()).links).toEqual([])
    expect((await download(wrong.id)).status).toBe(403)
    expect((await download(right.id)).status).toBe(403)
    stack.signIn(adminA, companyA)
    expect(await (await download(right.id)).text()).toBe(documents.A)
    const [superseded] = await log('mail_attachment_decision.superseded')
    expect([superseded.company_id, superseded.entity_id]).toEqual([companyB, wrong.id])
    expect(JSON.stringify(superseded)).not.toContain(companyA)
  })

  it('bolagets brev innehåller bara brevtext även om den sammanställda texten innehåller bilagor', async () => {
    const marker = 'unik-bilagetext-utanfor-brevet'
    await stack.db().query('update public.manual_inbound_messages set normalized_text=$1 where id=$2', [marker, owned])
    const letter = await openLetter(clerkA, owned, companyA)
    expect(letter).toMatchObject({ body_text: 'Text', normalized_text: null, attachments: [] })
    expect(JSON.stringify(letter)).not.toContain(marker)
    expect(await openLetter(clerkA, owned, companyA, part(documents.A).mimePart)).toBeNull()
    expect(await openLetter(adminA, owned, companyA)).toMatchObject({ body_text: 'Text', normalized_text: null })
    expect(await openLetter(adminA, owned, companyA, part(documents.A).mimePart)).toMatchObject({ contentBase64: part(documents.A).contentBase64 })
    expect(await openLetter(reviewer, owned, null)).toMatchObject({ body_text: 'Text', normalized_text: marker })
  })

  it('aktivt delbeslut för samma bolag kräver den ordinarie beslutsvägen också efter att hela brevet tilldelats', async () => {
    const a = part(documents.A)
    await stack.db().query("select public.gridex_decide_manual_mail_attachment_v1($1,$2,$3,$4,'assigned',$5,'Organisationsnumret',null)",
      [reviewer, mail, a.mimePart, a.sha256, companyA])
    const decision = (await current(documents.A))!
    await stack.db().query('update public.manual_inbound_messages set company_id=$1 where id=$2', [companyA, mail])
    const check = async () => {
      const queue = await selectAs(stack.db(), { role: 'authenticated', userId: adminA },
        'select id,subject,from_email from public.gridex_manual_mail_review_v1 where id=$1', [mail])
      expect(queue).toMatchObject({ error: null, data: [] })
      for (const user of [adminA, reviewer]) {
        expect(await openLetter(user, mail, companyA)).toBeNull()
        for (const original of attachments) expect(await openLetter(user, mail, companyA, original.mimePart)).toBeNull()
      }
      expect(await openLetter(adminA, mail, null)).toBeNull()
      expect(await openLetter(reviewer, mail, null)).toMatchObject({
        body_text: 'Hemlig brevtext om båda bolagen', subject: 'Fullmakter', from_email: 'avsandare@example.invalid',
      })
    }
    await check()
    stack.signIn(adminA, companyA)
    expect((await download(decision.id)).status).toBe(403)
    await stack.db().query("select public.gridex_link_mail_attachment_customer_v1($1,$2,'K-1')", [reviewer, decision.id])
    await check()
    expect(await (await download(decision.id)).text()).toBe(documents.A)
  })

  it('hela brevet kan inte ges till ett bolag när en del tillhör ett annat eller hålls centralt', async () => {
    const assignMail = (company: string) => stack.db().query('update public.manual_inbound_messages set company_id = $2 where id = $1', [mail, company])
    await decide(documents.A, companyA)
    await expect(assignMail(companyB)).rejects.toThrow('manual_mail_part_belongs_elsewhere')
    await decide(documents.B, 'central')
    await expect(assignMail(companyA)).rejects.toThrow('manual_mail_part_belongs_elsewhere')
    // Ett brev som redan tillhör ett bolag kan inte delas upp i efterhand.
    expect(await decide(documents.B, companyB, { message_id: owned, expected_decision_id: '' })).toEqual({ ok: false, message: 'Hela mejlet tillhör redan ett bolag. Bilagan kan inte tilldelas separat.' })
  })

  it('beslutet gäller exakt den granskade filen, och en ändrad fil lämnas inte ut', async () => {
    expect(await decide(documents.A, companyA, { sha256: part(documents.B).sha256 })).toMatchObject({ ok: false, message: expect.stringContaining('har ändrats') })
    expect(await decide(documents.A, closed)).toMatchObject({ ok: false, message: expect.stringContaining('inte aktivt') })
    expect(await decide(documents.A, 'okänt')).toMatchObject({ ok: false, message: expect.stringContaining('Välj ett bolag') })
    expect(await decide(documents.A, companyA, { reason: ' x ' })).toMatchObject({ ok: false, message: expect.stringContaining('Skriv vad beslutet bygger på') })
    expect(await decisions()).toEqual([])
    await decide(documents.A, companyA)
    const decision = (await current(documents.A))!
    const replaced = attachments.map(a => a.mimePart === decision.mime_part ? { ...part(documents.B), mimePart: a.mimePart } : a)
    await stack.db().query('update public.manual_inbound_messages set attachments = $2::jsonb where id = $1', [mail, JSON.stringify(replaced)])
    stack.signIn(adminA, companyA)
    expect((await download(decision.id)).status).toBe(403)
    expect((await companyPage()).links).toEqual([])
    expect((await log('access_denied')).at(-1)?.metadata.reason).toBe('mail_attachment_content_changed')
  })

  it('granskningssidan visar beslut, historik och ett formulär per fil', async () => {
    await decide(documents.A, companyB); await decide(documents.A, companyA, { reason: 'Rättat efter kontroll' }); await decide(documents.B, 'central')
    stack.signIn(reviewer)
    const html = renderToStaticMarkup(await resolve(await Page({ params: Promise.resolve({ id: mail }) })))
    expect(html.match(/aria-label="Beslut för mandat\.pdf"/g)).toHaveLength(3)
    expect(html).toContain('Tilldelad Bolag Alfa'); expect(html).toContain('Rättat efter kontroll'); expect(html).toContain('Hålls centralt, inget bolag')
    expect(html).toContain('Tidigare beslut'); expect(html).toContain('Tilldelad Bolag Beta')
    expect(html).toContain('Inget beslut om bilagan ännu.')
    expect(html).not.toContain('Stängt bolag')
    expect(html).toContain(`name="expected_decision_id" value="${(await current(documents.A))!.id}"`)
    const ownedHtml = renderToStaticMarkup(await resolve(await Page({ params: Promise.resolve({ id: owned }) })))
    expect(ownedHtml).toContain('Hela mejlet tillhör bolaget ovan'); expect(ownedHtml).not.toContain('Beslut för mandat.pdf')
    expect(stack.unsupported).toEqual([])
  })

  it('RLS: en bolagssession ser bara sitt gällande beslut, aldrig skälet, och kan inte skriva', async () => {
    await decide(documents.A, companyB); await decide(documents.A, companyA); await decide(documents.B, companyB); await decide(documents.other, 'central')
    for (const [user, company, content] of [[adminA, companyA, documents.A], [adminB, companyB, documents.B]]) {
      stack.signIn(user, company)
      const client = await createSupabaseServerClient()
      expect((await client.from('manual_inbound_attachment_decisions').select('id,company_id')).data).toEqual([{ id: (await current(content))!.id, company_id: company }])
      for (const column of ['reason', 'decided_by', 'manual_inbound_message_id']) expect((await client.from('manual_inbound_attachment_decisions').select(column)).error?.code).toBe('42501')
      expect((await client.from('manual_inbound_attachment_decisions').delete().neq('id', mail)).error?.code).toBe('42501')
      expect((await client.rpc('gridex_read_company_mail_attachment_v1', { p_actor_user_id: user, p_company_id: company, p_decision_id: (await current(content))!.id })).error?.code).toBe('42501')
    }
    const { rows } = await stack.db().query<{ name: string; anon: boolean; session: boolean; path: string[] | null }>(`select p.proname as name, has_function_privilege('anon', p.oid, 'execute') as anon,
      has_function_privilege('authenticated', p.oid, 'execute') as session, p.proconfig as path from pg_proc p where p.proname in
      ('gridex_manual_mail_attachment_part_v1','gridex_decide_manual_mail_attachment_v1','gridex_list_manual_mail_attachment_decisions_v1','gridex_list_company_mail_attachments_v1','gridex_read_company_mail_attachment_v1','gridex_guard_manual_mail_part_custody_v1')`)
    expect(rows).toHaveLength(6)
    for (const row of rows) { expect([row.name, row.anon, row.session]).toEqual([row.name, false, false]); expect(row.path?.[0]).toMatch(/^search_path=pg_catalog/) }
    expect((await stack.db().query(`select kind from public.platform_table_classification where table_name = 'manual_inbound_attachment_decisions'`)).rows).toEqual([{ kind: 'mixed' }])
  })
})
