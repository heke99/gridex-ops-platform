// r443: T26 kanalgodkännande audit
// Ägarbeslut 2026-12-21: varje godkännande och återkallelse av en nätägares
// anmälningskanal skrivs till audit_logs (vem, när, nätägare, kanal, beslut).
// Kör audit_logs, dess normaliseringstrigger och kanaltabellen ur supabase/schema.sql
// samt framåtmigreringen 20261221500000 i PGlite med syntetiska data. Bara
// plattformens behörighetsfunktion är ersatt av en testtabell.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const schema = readFileSync('supabase/schema.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20261221500000_ediel_t26_channel_audit.sql', 'utf8')
function slice(source: string, start: string, end: string) {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  if (from < 0 || to < 0) throw Error(start)
  return source.slice(from, to + end.length)
}
const APPROVE = 'public.gridex_approve_grid_owner_termination_notice_channel_v1('
const REVOKE = 'public.gridex_revoke_grid_owner_termination_notice_channel_v1('
const AUDIT_INSERT = /\n  INSERT INTO public\.audit_logs [\s\S]*?'agarbeslut-2026-12-21'\)\);/

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ownerA = uid(41), ownerPrivate = uid(43), companyB = uid(2)
const platformAdmin = uid(6), tenantUser = uid(5)
let db: PGlite

async function call(sql: string, params: unknown[]) {
  await db.exec('BEGIN;SET LOCAL ROLE service_role')
  try {
    const { rows } = await db.query<{ result: Row }>(sql, params)
    await db.exec('COMMIT')
    return rows[0].result
  } catch (error) {
    await db.exec('ROLLBACK')
    throw error
  }
}
const approve = (actor: string | null, gridOwnerId = ownerA, address = 'natagare@example.test') =>
  call(`SELECT public.gridex_approve_grid_owner_termination_notice_channel_v1($1,'email',$2,'avtal-2026-12',$3) result`,
    [gridOwnerId, address, actor])
const revoke = (actor: string | null, channelId: string, gridOwnerId = ownerA) =>
  call(`SELECT public.gridex_revoke_grid_owner_termination_notice_channel_v1($1,$2,$3) result`, [gridOwnerId, channelId, actor])
const audits = async () => (await db.query<Row>(`SELECT * FROM public.audit_logs ORDER BY created_at, action`)).rows
const json = (value: unknown) => JSON.parse(JSON.stringify(value))

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    GRANT USAGE ON SCHEMA public TO service_role;
    CREATE TABLE public.grid_owners (id uuid PRIMARY KEY, company_id uuid, name text NOT NULL);
    CREATE TABLE public.test_platform_admins (user_id uuid PRIMARY KEY);
    CREATE FUNCTION public.canonical_actor_is_platform_admin(p_user_id uuid) RETURNS boolean LANGUAGE sql STABLE
      AS 'SELECT EXISTS (SELECT 1 FROM public.test_platform_admins WHERE user_id = p_user_id)';
  `)
  await db.exec(slice(schema, 'CREATE TABLE public.audit_logs (', '\n);'))
  await db.exec(slice(schema, 'CREATE FUNCTION public.gridex_normalize_audit_context_v1()', '\n$$;'))
  await db.exec(`CREATE TRIGGER audit_logs_normalize_context_v1 BEFORE INSERT OR UPDATE ON public.audit_logs
    FOR EACH ROW EXECUTE FUNCTION public.gridex_normalize_audit_context_v1();`)
  await db.exec(slice(schema, 'CREATE TABLE public.grid_owner_termination_notice_channels (', '\n);'))
  await db.exec(`CREATE UNIQUE INDEX grid_owner_termination_notice_channels_active_uidx
    ON public.grid_owner_termination_notice_channels (grid_owner_id, channel_type, lower(address)) WHERE revoked_at IS NULL;`)
  // Nuvarande produktionskroppar först, sedan framåtmigreringen.
  await db.exec(slice(schema, 'CREATE FUNCTION ' + APPROVE, '\n$_$;'))
  await db.exec(slice(schema, 'CREATE FUNCTION ' + REVOKE, '\n$$;'))
  await db.exec(migration)
  await db.query(`INSERT INTO public.grid_owners VALUES ($1,NULL,'Nätägare A'),($2,$3,'Privat nätägare B')`, [ownerA, ownerPrivate, companyB])
  await db.query(`INSERT INTO public.test_platform_admins VALUES ($1)`, [platformAdmin])
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec('DELETE FROM public.audit_logs; DELETE FROM public.grid_owner_termination_notice_channels')
})

describe('T26 kanalgodkännande audit', () => {
  it('migreringen är 20261221200000-kropparna plus exakt audit-raden och är det som schema.sql fångat', () => {
    // schema.sql är fångad efter denna migrering; förtillståndet är 20261221200000:s kroppar.
    const t26 = readFileSync('supabase/migrations/20261221200000_ediel_t26_supplier_termination_anchor.sql', 'utf8')
    const inner = (source: string, start: string, open: string, close: string) => {
      const from = source.indexOf(start)
      const o = source.indexOf(open, from) + open.length
      const c = source.indexOf(close, o)
      if (from < 0 || o < open.length || c < 0) throw Error(`${start} not found`)
      return source.slice(o, c)
    }
    for (const [name, open, close] of [[APPROVE, 'AS $_$', '\n$_$;'], [REVOKE, 'AS $$', '\n$$;']] as const) {
      const current = slice(schema, 'CREATE FUNCTION ' + name, close)
      const next = slice(migration, 'CREATE OR REPLACE FUNCTION ' + name, close)
      expect(next.match(new RegExp(AUDIT_INSERT.source, 'g'))).toHaveLength(1)
      expect(next.replace('CREATE OR REPLACE FUNCTION', 'CREATE FUNCTION')).toBe(current)
      expect(inner(migration, 'CREATE OR REPLACE FUNCTION ' + name, open, close).replace(AUDIT_INSERT, ''))
        .toBe(inner(t26, 'CREATE OR REPLACE FUNCTION ' + name, 'AS $body$', '\n$body$;'))
    }
  })

  it('godkännande skriver exakt en audit-rad med vem, när, nätägare, kanal och beslut', async () => {
    const before = Date.now()
    const result = await approve(platformAdmin)
    expect(result.result).toBe('created')
    const channel = result.channel as Row
    const rows = await audits()
    expect(rows).toHaveLength(1)
    const [row] = rows
    expect(row).toMatchObject({
      company_id: null,
      actor_user_id: platformAdmin,
      actor_type: 'user',
      system_actor: null,
      entity_type: 'grid_owner_termination_notice_channel',
      entity_id: channel.id,
      resource_type: 'grid_owner_termination_notice_channel',
      resource_id: channel.id,
      action: 'grid_owner_termination_notice_channel.approved',
      old_values: null,
    })
    expect(json(row.new_values)).toEqual(json(channel))
    expect(row.metadata).toMatchObject({
      decision: 'approve', grid_owner_id: ownerA, channel_id: channel.id, channel_type: 'email',
      address: 'natagare@example.test', evidence_reference: 'avtal-2026-12',
    })
    expect(new Date((row.metadata as Row).decided_at as string).toISOString()).toBe(new Date(channel.approved_at as string).toISOString())
    expect((row.created_at as Date).getTime()).toBeGreaterThanOrEqual(before - 1000)
    expect(row.request_id).toEqual(expect.any(String))
  })

  it('ett idempotent omförsök ändrar inget och skriver ingen ny rad', async () => {
    await approve(platformAdmin)
    expect((await approve(platformAdmin)).result).toBe('existing')
    expect(await audits()).toHaveLength(1)
  })

  it('återkallelse skriver exakt en audit-rad med före- och eftervärden', async () => {
    const channel = (await approve(platformAdmin)).channel as Row
    const revoked = await revoke(platformAdmin, channel.id as string)
    const rows = (await audits()).filter((row) => row.action === 'grid_owner_termination_notice_channel.revoked')
    expect(rows).toHaveLength(1)
    const [row] = rows
    expect(row).toMatchObject({
      company_id: null,
      actor_user_id: platformAdmin,
      actor_type: 'user',
      entity_type: 'grid_owner_termination_notice_channel',
      entity_id: channel.id,
    })
    expect(json(row.new_values)).toEqual(json(revoked))
    expect(row.old_values).toMatchObject({ id: channel.id, revoked_at: null, revoked_by: null })
    expect(row.metadata).toMatchObject({
      decision: 'revoke', grid_owner_id: ownerA, channel_id: channel.id, channel_type: 'email', address: 'natagare@example.test',
    })
    expect(revoked.revoked_by).toBe(platformAdmin)
    expect(new Date((row.metadata as Row).decided_at as string).toISOString()).toBe(new Date(revoked.revoked_at as string).toISOString())
    expect(await audits()).toHaveLength(2)
  })

  it('nätägare med bolag ger ändå en bolagslös rad, så tenantanvändare inte läser plattformsbeslutet', async () => {
    await approve(platformAdmin, ownerPrivate, 'privat@example.test')
    const [row] = await audits()
    expect(row.company_id).toBeNull()
    expect(row.metadata).toMatchObject({ grid_owner_id: ownerPrivate })
  })

  it('icke-administratör avvisas och ingen audit-rad skrivs', async () => {
    await expect(approve(tenantUser)).rejects.toThrow(/termination_notice_channel_approval_forbidden/)
    await expect(approve(null)).rejects.toThrow(/termination_notice_channel_approval_forbidden/)
    const channel = (await approve(platformAdmin)).channel as Row
    await db.exec('DELETE FROM public.audit_logs')
    await expect(revoke(tenantUser, channel.id as string)).rejects.toThrow(/termination_notice_channel_approval_forbidden/)
    await expect(revoke(null, channel.id as string)).rejects.toThrow(/termination_notice_channel_approval_forbidden/)
    expect(await audits()).toEqual([])
    const { rows } = await db.query<Row>(`SELECT revoked_at FROM public.grid_owner_termination_notice_channels`)
    expect(rows).toEqual([{ revoked_at: null }])
  })

  it('misslyckad återkallelse skriver ingen audit-rad', async () => {
    await expect(revoke(platformAdmin, uid(999))).rejects.toThrow(/termination_notice_channel_not_found/)
    expect(await audits()).toEqual([])
  })

  it('grants: bara service_role får köra funktionerna', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      const { rows } = await db.query<{ approve: boolean; revoke: boolean }>(`SELECT
        has_function_privilege($1, 'public.gridex_approve_grid_owner_termination_notice_channel_v1(uuid,text,text,text,uuid)', 'EXECUTE') approve,
        has_function_privilege($1, 'public.gridex_revoke_grid_owner_termination_notice_channel_v1(uuid,uuid,uuid)', 'EXECUTE') revoke`, [role])
      expect(rows[0]).toEqual({ approve: role === 'service_role', revoke: role === 'service_role' })
    }
  })
})
