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
const [company, other, actor, message, box, first, second, parseA, parseB] = Array.from({length: 9}, (_, i) => id(i + 1))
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
      create table public.inbound_email_messages(id uuid,company_id uuid,environment text,sender_ediel_id text,interchange_reference text,mailbox_id uuid,received_at timestamptz,
        raw_edifact_payload text,body_text text,raw_email text,internet_message_id text,raw_message_sha256 text,
        processing_status text, match_status text,error_message text,match_payload jsonb,updated_at timestamptz);
      create table public.inbound_email_attachments(id uuid,inbound_email_message_id uuid,company_id uuid,raw_text text);
      create table public.inbound_ediel_parse_results(id uuid,inbound_email_message_id uuid,company_id uuid,raw_payload text,
        sender_ediel_id text,receiver_ediel_id text,application_reference text,interchange_reference text,message_family text,message_code text);
    `)
    for (const table of ['receptions', 'response_requests']) {
      await db.exec(ddl('CREATE TABLE gridex_ediel_inbound_receptions.' + table + ' (', '\n);'))
    }
    await db.exec(ddl('CREATE UNIQUE INDEX one_first_reception_per_original ', ';'))
    await db.exec(ddl('CREATE FUNCTION gridex_ediel_inbound_receptions.result_v1(', '$$;'))
    await db.exec(ddl('CREATE FUNCTION public.ediel_record_inbound_reception_v1(', 'END $_$;'))
    await db.exec(ddl('CREATE FUNCTION public.ediel_inbound_reception_request_v1(', 'END $$;'))
    await db.query("insert into public.ediel_mailboxes values ($1,$2,'test',false,'test@example.invalid')", [box, company])
    await db.query("insert into public.ediel_messages values ($1,$2,'inbound','edifact','test',$3,'91100','21660','23-DDQ-E66-S','A09','UTILTS','E66',$4)", [message, company, raw, first])
    port.from.mockImplementation((table: string) => {
      expect(table).toBe('inbound_email_messages')
      const filters = new Map<string,string>()
      return {
        select(columns: string) { expect(columns).toBe('id'); return this },
        eq(key: string, value: string) { filters.set(key,value); return this },
        async limit(count: number) {
          const rows = await db.query('select id from public.inbound_email_messages where environment=$1 and sender_ediel_id=$2 and interchange_reference=$3 limit $4',
            [filters.get('environment'), filters.get('sender_ediel_id'), filters.get('interchange_reference'), count])
          return { data:rows.rows, error:null }
        },
      }
    })
    for (const [mail, parse, time] of [[first,parseA,'14:30'],[second,parseB,'14:35']]) {
      await db.query("insert into public.inbound_email_messages(id,company_id,environment,sender_ediel_id,interchange_reference,mailbox_id,received_at,raw_edifact_payload) values ($1,$2,'test','91100','A09',$3,$4,$5)", [mail,company,box,'2026-12-19T'+time+':00Z',raw])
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
