import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { readInboundReceptionRequest, recordInboundReception, requireFirstReception, InboundReceptionHeldError } from '@/lib/ediel/inbound/receptions'
import { planOmbudContrl } from '@/lib/ediel/ack/ombudContrl'
import { applyInboundServiceCheckModes, checkInboundInterchangeService } from '@/lib/ediel/core/inboundServiceChecks'
import { findInterchangeReferenceReuse } from '@/lib/inbound-mail/interchangeReferenceReuse'

const port = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: port }))

const id = (n: number) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [company, other, actor, message, box, parseA, parseB] = Array.from({length: 7}, (_, i) => id(i + 1))
const raw = "UNB+UNOC:3+91100+21660+261219:1430+A09++23-DDQ-E66-S'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+DOC+9'UNT+3+1'UNZ+1+A09'"

// The two retained source envelopes are synthetic. Classification, replays,
// response request and re-read use the actual SQL. No business sink or SMTP.
it('PROV.A09 retains both arrivals, holds one duplicate response and rejects cross-tenant selectors', async () => {
  const db = new PGlite()
  try {
    const schema = readFileSync('supabase/schema.sql', 'utf8')
    function ddl(start: string, end: string) {
      const i = schema.indexOf(start), j = schema.indexOf(end, i)
      if (i < 0 || j < 0) throw Error(start)
      return schema.slice(i, j + end.length)
    }
    await db.exec(`
      create schema gridex_ediel_inbound_receptions;
      create schema gridex_received_sources;
      create table gridex_received_sources.validation_assessments(id uuid,source_message_id uuid,company_id uuid,environment text,source_payload_hash text,previous_assessment_id uuid);
      create function gridex_ediel_inbound_receptions.authorize_v1(c uuid, actor uuid, permission text)
      returns void language plpgsql as $$begin
        if actor is distinct from '${actor}'::uuid or c not in ('${company}', '${other}') or permission not in ('communication.write','communication.read')
        then raise exception 'test_actor_denied';end if;
      end$$;
      create table public.ediel_messages(id uuid,company_id uuid,direction text,message_standard text,environment text,
        raw_payload text,sender_ediel_id text,receiver_ediel_id text,application_reference text,interchange_reference text,message_family text,message_code text,mailbox_message_id text);
      create table public.ediel_mailboxes(id uuid,company_id uuid,environment text,is_shared_platform_mailbox boolean,email_address text);
      create table public.inbound_ediel_parse_results(id uuid,inbound_email_message_id uuid,company_id uuid,raw_payload text,
        sender_ediel_id text,receiver_ediel_id text,application_reference text,interchange_reference text,message_family text,message_code text);
    `)
    // Exercise the real transport uniqueness rules. Legacy recovery, foreign
    // keys, RLS, triggers and authorization are outside this finite fixture.
    for (const table of ['inbound_email_messages', 'inbound_email_attachments', 'inbound_processing_jobs']) {
      await db.exec(ddl('CREATE TABLE public.' + table + ' (', '\n);'))
    }
    for (const index of ['company_sender_interchange','company_sender_tx_external','imap_transport','mailbox_message']) {
      await db.exec(ddl('CREATE UNIQUE INDEX ux_inbound_email_messages_' + index + ' ', ';'))
    }
    await db.exec(`
      create role service_role;
      create schema gridex_ediel_transport;
      create function gridex_ediel_transport.recover_legacy_imap_job_v1(public.inbound_email_messages,jsonb)
        returns uuid language sql as $$select null::uuid$$;
      grant usage on schema gridex_ediel_transport to service_role;
      grant select,update on public.ediel_mailboxes to service_role;
      grant select,insert on public.inbound_email_messages,public.inbound_email_attachments,
        public.inbound_processing_jobs to service_role;
    `)
    await db.exec(ddl('CREATE FUNCTION public.gridex_store_verified_imap_intake_v1(', 'END\n$$;'))
    for (const table of ['receptions', 'response_requests']) {
      await db.exec(ddl('CREATE TABLE gridex_ediel_inbound_receptions.' + table + ' (', '\n);'))
    }
    await db.exec(ddl('CREATE UNIQUE INDEX one_first_reception_per_original ', ';'))
    await db.exec(ddl('CREATE FUNCTION gridex_ediel_inbound_receptions.result_v1(', '$$;'))
    await db.exec(ddl('CREATE FUNCTION public.ediel_record_inbound_reception_v1(', 'END $_$;'))
    await db.exec(ddl('CREATE FUNCTION public.ediel_inbound_reception_request_v1(', 'END $$;'))
    await db.query("insert into public.ediel_mailboxes values ($1,$2,'test',false,'test@example.invalid')", [box, company])
    async function intake(uid: number, time: string, patch: Record<string,unknown> = {}) {
      const row = {
        mailbox_id: box, company_id: company, observed_mailbox_company_id: company, environment: 'test',
        sender_ediel_id: '91100', receiver_ediel_id: '21660', interchange_reference: 'A09',
        message_family: 'UTILTS', message_code: 'E66', internet_message_id: '<a09@example.invalid>',
        received_at: '2026-12-19T' + time + ':00Z', received_at_source: 'imap_internal_date',
        raw_edifact_payload: raw, raw_mailbox_bytes_sha256: createHash('sha256').update(raw).digest('hex'),
        imap_account_scope: 'a'.repeat(64), imap_folder: 'INBOX', imap_uid_validity: 17, imap_uid: uid, ...patch,
      }
      await db.exec('set role service_role')
      try {
        return (await db.query<{r:{id:string;deduped:boolean}}>(
          "select public.gridex_store_verified_imap_intake_v1($1::jsonb,'[]'::jsonb) r", [JSON.stringify(row)]
        )).rows[0].r
      } finally { await db.exec('reset role') }
    }
    const first = (await intake(51, '14:30')).id
    expect(await intake(51, '14:30')).toEqual({id:first, deduped:true})
    await expect(intake(51, '14:30', {raw_mailbox_bytes_sha256:'b'.repeat(64)})).rejects.toThrow('imap_transport_identity_bytes_conflict')
    await expect(intake(52, '14:35', {observed_mailbox_company_id:other})).rejects.toThrow('verified_imap_mailbox_scope_changed')
    await db.query("insert into public.ediel_messages values ($1,$2,'inbound','edifact','test',$3,'91100','21660','23-DDQ-E66-S','A09','UTILTS','E66',$4)", [message, company, raw, first])
    port.from.mockImplementation((table: string) => {
      const filters = new Map<string,string>()
      if (table === 'ediel_messages') {
        // This small fixture stores the link to the original under mailbox_message_id.
        let ids: string[] = []
        return {
          select(columns: string) { expect(columns).toBe('id,inbound_email_message_id'); return this },
          eq(key: string, value: string) { filters.set(key,value); return this },
          is(key: string, value: null) { expect([key, value]).toEqual(['company_id', null]); return this },
          in(key: string, values: string[]) { expect(key).toBe('inbound_email_message_id'); ids = values; return this },
          order(key: string) { expect(key).toBe('id'); return this },
          async range(from: number, to: number) {
            const result = await db.query('select id, mailbox_message_id as inbound_email_message_id from ediel_messages where company_id is not distinct from $1 and direction=$2 and mailbox_message_id=any($3) order by id limit $4 offset $5',
              [filters.get('company_id') ?? null, filters.get('direction'), ids, to - from + 1, from])
            return { data: result.rows, error: null }
          },
        }
      }
      expect(table).toBe('inbound_email_messages')
      let columns = '', ordered = ''
      const read = async (count: number, offset = 0) => (await db.query<Record<string, unknown>>(`select ${columns.replace('ediel_mailboxes(email_address)', 'null as ediel_mailboxes').replace('received_at,', 'to_jsonb(received_at) as received_at,')} from public.inbound_email_messages
        where ${[...filters.keys()].map((key, i) => `${key}::text=$${i + 1}`).join(' and ')} ${ordered && `order by ${ordered}`} limit ${count} offset ${offset}`, [...filters.values()])).rows
      return {
        select(selected: string) {
          const identity = 'id,company_id,ediel_mailboxes(email_address),internet_message_id,raw_edifact_payload,raw_mailbox_bytes_sha256,match_status,match_payload'
          expect(['id,received_at,received_at_source', identity, identity + ',raw_email']).toContain(selected)
          columns = selected
          return this
        },
        order(key: string) { ordered += (ordered && ',') + key; return this },
        async maybeSingle() { return { data: (await read(2))[0] ?? null, error: null } },
        eq(key: string, value: string) { filters.set(key,value); return this },
        async limit(count: number) { return { data: await read(count), error: null } },
        async range(from: number, to: number) { return { data: await read(to - from + 1, from), error: null } },
      }
    })
    async function checkEnvelope(mail:string, parse:string) {
      await db.query("insert into public.inbound_ediel_parse_results values ($1,$2,$3,$4,'91100','21660','23-DDQ-E66-S','A09','UTILTS','E66')", [parse,mail,company,raw])
      const reuse = await findInterchangeReferenceReuse({
        inboundEmailMessageId: mail, environment:'test', senderEdielId:'91100', interchangeReference:'A09', requireOwnReception:true,
      })
      expect(reuse.map(item => item.defectId)).toEqual(mail === first ? [] : ['A-UNB-DUBBLETT'])
      const plan = planOmbudContrl({
        rawPayload:raw, interchangeReference:'ACK09', messageReference:'1',
        serviceChecks:applyInboundServiceCheckModes([...checkInboundInterchangeService(raw), ...reuse]),
      })
      if (plan.status !== 'planned') throw Error(plan.reason)
      expect(plan.rawPayload.split("'").filter(segment => segment.startsWith('UCI+')))
        .toEqual(['UCI+A09+91100+21660+' + (mail === first ? '1' : '4')])
    }
    await checkEnvelope(first,parseA)
    const secondReceipt = await intake(52, '14:35')
    expect(secondReceipt.deduped).toBe(false)
    const second = secondReceipt.id
    expect(second).not.toBe(first)
    await checkEnvelope(second,parseB)
    expect(await findInterchangeReferenceReuse({
      inboundEmailMessageId:first, environment:'test', senderEdielId:'91100', interchangeReference:'A09', requireOwnReception:true,
    })).toEqual([])
    expect(await intake(52, '14:35')).toEqual({id:second,deduped:true})
    const jobs = await db.query<{mail:string}>(
      "select inbound_email_message_id as mail from public.inbound_processing_jobs where company_id=$1 and mailbox_id=$2 and status='queued'",
      [company,box])
    expect(jobs.rows.map(row => row.mail).sort()).toEqual([first,second].sort())
    port.rpc.mockImplementation(async (name: string, args: Record<string,string>) => {
      const values = [args.p_company_id, args.p_message_id, args.p_actor_user_id, args.p_inbound_email_message_id]
      if (name === 'ediel_record_inbound_reception_v1') values.push(args.p_parse_result_id)
      else expect(name).toBe('ediel_inbound_reception_request_v1')
      const sql = values.length === 5
        ? 'select public.ediel_record_inbound_reception_v1($1,$2,$3,$4,$5) r'
        : 'select public.ediel_inbound_reception_request_v1($1,$2,$3,$4) r'
      return {data:(await db.query<{r: unknown}>(sql, values)).rows[0].r, error:null}
    })
    const record = (mail: string, parse: string, tenant = company, user = actor) =>
      recordInboundReception({companyId:tenant, actorUserId:user, messageId:message, inboundEmailMessageId:mail, parseResultId:parse})
    const a=await record(first,parseA), b=await record(second,parseB)
    expect(() => requireFirstReception(a)).not.toThrow()
    expect(() => requireFirstReception(b)).toThrow(InboundReceptionHeldError)
    const replay = await record(second,parseB)
    expect(() => requireFirstReception(replay)).toThrow(InboundReceptionHeldError)
    const hash=createHash('sha256').update(raw).digest('hex')
    expect(a).toMatchObject({classification:'first_reception',status:'observed',isReplay:false,businessEffectAuthorized:false,responseRequestId:null,receivedPayloadHash:hash})
    expect(b).toMatchObject({classification:'protocol_duplicate',status:'held',isReplay:false,businessEffectAuthorized:false,reason:'authentic_duplicate_transport_response_policy_required',receivedPayloadHash:hash})
    expect(b.receptionId).not.toEqual(a.receptionId)
    expect(b.receivedAt).not.toEqual(a.receivedAt)
    expect(b.responseRequestId).toBeTruthy()
    expect(await record(first,parseA)).toEqual({...a,isReplay:true})
    expect(replay).toEqual({...b,isReplay:true})
    await expect(record(second,parseB,other)).rejects.toThrow('ediel_reception_original_not_owned')
    await expect(record(second,parseB,company,other)).rejects.toThrow('test_actor_denied')
    await expect(record(second,parseA)).rejects.toThrow('ediel_real_reception_source_scope_required')
    const read = (tenant:string) => readInboundReceptionRequest({
      companyId:tenant, messageId:message, actorUserId:actor, inboundEmailMessageId:second,
    })
    expect(await read(other)).toBeNull()
    expect(await read(company)).toMatchObject({...b,isReplay:true,firstOutcomeAvailable:false,duplicateResponseActivated:false})
    expect((await db.query(`select (select count(*)::int from gridex_ediel_inbound_receptions.receptions where scope->>'interchangeReference'='A09') arrivals,
      (select count(*)::int from gridex_ediel_inbound_receptions.response_requests) requests,
      (select count(*)::int from public.inbound_email_messages where processing_status='manual_review' and match_status='protocol_response_held') held`)).rows).toEqual([{arrivals:2,requests:1,held:1}])
  } finally { await db.close() }
}, 30000)
