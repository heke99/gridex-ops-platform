// r4456: PM.02, NY.63
// Bara servern får läsa ett sparat val vars händelse redan har ett påbörjat meddelande. Hela schemat, två bolag.
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { CAPTURE_BEFORE_COLLECTION_12, createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
const id = (n: number) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0')
const patch = '20270120522000_production_draft_resume'
// Den nuvarande bilden innehåller redan ändringen. Läget före den prövas på den tidigare bilden, med samma krav efteråt.
const captured = isCaptured(patch + '.sql')
it.each(captured ? ['tidigare bild', 'nuvarande bild'] : ['nuvarande bild'])('läser det sparade valet efter reservation och nekar allt annat: %s', async capture => {
  const earlier = capture === 'tidigare bild'
  const db = await createFullCanonicalDatabase(earlier ? CAPTURE_BEFORE_COLLECTION_12 : undefined)
  try {
    await applyForwardMigration(db, '20270120431301_production_notice_reviews')
    await db.exec(`create or replace function public.ediel_production_contract_source_v1(p_company_id uuid,p_event_id uuid,p_actor_user_id uuid)
      returns jsonb language sql as $$select '{"status":"authorized","brpEdielId":"12345"}'::jsonb$$;
      insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid where t.tgname='e035_process_after_write' on conflict do nothing;
      create or replace function public.gridex_can_read_company(p_company_id uuid) returns boolean language sql as $$ select auth.jwt()->>'company'=p_company_id::text $$;
      create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid,p_company_id uuid,p_permission text) returns boolean language sql as
        $$ select right(p_actor_user_id::text,2)::int-50=right(p_company_id::text,2)::int $$;`)
    const scope = (n: number) => ({ company: id(n), customer: id(10 + n), site: id(20 + n), point: id(30 + n), actor: id(50 + n), event: id(60 + n), message: id(70 + n) })
    for (const n of [1, 2]) {
      const s = scope(n)
      await db.exec(`set session_replication_role=replica;
        insert into public.customer_sites(id,company_id,customer_id) values('${s.site}','${s.company}','${s.customer}');
        insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id,measurement_type,product_direction,ediel_metering_point_id)
          values('${s.point}','${s.company}','${s.customer}','${s.site}','735999100000000016','production','production','735999100000000016');
        insert into gridex_received_sources.production_contract_events values('${s.event}','${s.company}','production','${id(81)}','${s.customer}','${s.point}','${id(82)}','${id(83)}','1','${'a'.repeat(64)}',
          '11111','22222','735999100000000016','9','TES','signed','2027-02-28T23:00:00Z',null,'ref','1','${'a'.repeat(64)}','ref','${'a'.repeat(64)}','1','${id(84)}',now());
        set session_replication_role=origin;`)
    }
    type Out = { fingerprint: string; reserved?: { messageId: string | null }; previous: unknown }
    const read = async (n: number, o: { origin?: string; expected?: string; writer?: string | null; company?: string } = {}) => {
      const s = scope(n), writer = o.writer === undefined ? s.actor : o.writer
      await db.exec(writer ? `set request.jwt.claims='{"role":"service_role"}'; set role service_role`
        : `set request.jwt.claims='{"role":"authenticated","company":"${s.company}","sub":"${s.actor}"}'; set role authenticated`)
      try {
        return (await db.query<{ r: Out }>('select public.gridex_production_proposal_v1($1,$2,$3,null,$4::jsonb,$5,$6,$7) r', [o.company ?? s.company, s.customer, s.point,
          JSON.stringify({ kind: s.event, origin: o.origin ?? 'obligation' }), o.expected ?? null, o.expected ? 'b'.repeat(64) : null, writer])).rows[0].r
      } finally { await db.exec('reset role') }
    }
    const first = await read(1), other = await read(2)
    await read(1, { expected: first.fingerprint }); await read(2, { expected: other.fingerprint })
    const reserve = (n: number, message: boolean) => { const s = scope(n)
      return db.exec(`set session_replication_role=replica; delete from gridex_received_sources.production_contract_origins where event_id='${s.event}';
        insert into gridex_received_sources.production_contract_origins(event_id,intent_id,company_id,actor_user_id,outbound_request_id,message_id,payload_hash)
        values('${s.event}','${id(90 + n)}','${s.company}','${s.actor}','${id(92 + n)}',${message ? `'${s.message}','${'a'.repeat(64)}'` : 'null,null'}); set session_replication_role=origin;`) }
    await reserve(1, false)
    // Före ändringen: ett avbrutet försök går varken att läsa eller slutföra.
    if (earlier || !captured) await expect(read(1)).rejects.toThrow(/already_reserved/)
    if (earlier) await db.exec(readFileSync(`supabase/migrations/${patch}.sql`, 'utf8'))
    else await applyForwardMigration(db, patch)
    expect(await read(1)).toMatchObject({ fingerprint: first.fingerprint, reserved: { messageId: null } })
    await reserve(1, true)
    expect((await read(1)).reserved).toEqual({ messageId: scope(1).message })
    expect(await read(2)).not.toHaveProperty('reserved')
    // Annat val, ny sparning, en vanlig inloggad läsning och ett annat bolag nekas som förut.
    await expect(read(1, { origin: 'Z03L' })).rejects.toThrow(/already_reserved/)
    await expect(read(1, { expected: first.fingerprint })).rejects.toThrow(/already_reserved/)
    await expect(read(1, { writer: null })).rejects.toThrow(/already_reserved/)
    await expect(read(1, { company: id(2) })).rejects.toThrow(/forbidden/)
    await expect(db.exec(readFileSync(`supabase/migrations/${patch}.sql`, 'utf8'))).rejects.toThrow(/prerequisite_changed/)
    expect((await db.query<{ n: number }>('select (select count(*) from public.ediel_messages)::int+(select count(*) from public.ediel_outbox)::int n')).rows).toEqual([{ n: 0 }])
  } finally { await db.close() }
}, 180_000)
