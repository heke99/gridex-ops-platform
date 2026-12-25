// Svar och affärer i kön, för proven av NY.53, NY.58 och NY.68. Bygger på de tre bolagen i newBusinessGateDatabase.
// Alla namn, id och adresser är påhittade. Raden från mottagningen läggs in direkt; native-provet låter mottagningen skapa den.
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './forwardMigration'
import { applyPendingMigrations } from './pendingMigrations'
import { CLIENT_A, CLIENT_B, createNewBusinessDatabase, EDIEL_ID, seed, uid } from './newBusinessGateDatabase'

export const MIGRATION = '20270103100000_ediel_responses_any_company_status'
export const PARTNER = '91101', PORTAL = '91100'
/** Plattformens tekniska person: super_admin och medlem i båda bolagen, med uttrycklig rätt till mätvärden. */
export const AUTOMATION = uid(15)
/** Vanlig medlem i bolag A med behörighet att sända. */
export const MEMBER = uid(16)
/** super_admin utan medlemskap. */
export const NO_MEMBERSHIP = uid(17)

export async function createResponseDatabase(before?: (db: PGlite) => Promise<unknown>): Promise<PGlite> {
  const db = await createNewBusinessDatabase()
  const people = [[AUTOMATION, 'teknisk'], [MEMBER, 'medlem'], [NO_MEMBERSHIP, 'utan']]
  await seed(db, `
    ${people.map(([id, name]) => `insert into auth.users(id,email,email_confirmed_at) values ('${id}','${name}@person.test',now()); insert into user_profiles(id,email,full_name,user_status) values ('${id}','${name}@person.test','Person ${name}','active')`).join(';')};
    insert into admin_users(user_id,role,is_active) values ('${AUTOMATION}','super_admin',true),('${NO_MEMBERSHIP}','super_admin',true);
    insert into permissions(key,name,is_active) select key,key,true from unnest(array['communication.read','communication.write','communication.send','ediel.send','metering.write']) key on conflict do nothing;
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values
      ('${CLIENT_A}','${AUTOMATION}','active',true,now(),'operations'),('${CLIENT_B}','${AUTOMATION}','active',true,now(),'operations'),('${CLIENT_A}','${MEMBER}','active',true,now(),'operations');
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select '${MEMBER}','${CLIENT_A}',id,key,'allow','active',true
      from permissions where key in ('communication.read','communication.write','communication.send','ediel.send','metering.write');
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select '${AUTOMATION}',c,id,key,'allow','active',true
      from permissions, unnest(array['${CLIENT_A}','${CLIENT_B}']::uuid[]) c where key='metering.write'`)
  await applyPendingMigrations(db, MIGRATION)
  await before?.(db)
  await applyForwardMigration(db, MIGRATION)
  return db
}

/** Samma ändring som livscykeln gör: bara ett aktivt bolag är is_active. */
export const setStatus = (db: PGlite, company: string, status: string) =>
  seed(db, `update companies set status='${status}',is_active=${status === 'active'} where id='${company}'`)

type Input = { company?: string; agent?: string; environment?: 'production' | 'test'; owner?: string | null; custody?: string | false; status?: 'ready' | 'held'; sha?: string }
const wire = (sender: string, receiver: string, ref: string, app: string, type: string, body: string[], test: boolean) =>
  `UNB+UNOC:3+${sender}:14+${receiver}:14+261222:1200+${ref}++${app}${test ? '++++1' : ''}'UNH+1+${type}'${body.map(segment => `${segment}'`).join('')}UNT+${body.length + 2}+1'UNZ+1+${ref}'`
const PRODAT = '23-DDQ-PRODAT', UTILTS = '23-DDQ-UTILTS'
const ref = (id: number) => `REFERENS${id}`

async function insert(db: PGlite, id: number, row: { company: string | null; environment: string; direction: string; family: string; code: string; receiver: string; app: string; raw: string; related?: string | null; standard?: string }) {
  await seed(db, `insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,receiver_ediel_id,application_reference,raw_payload,related_message_id,status,immutable_rendered_at,immutable_payload_hash)
    values ('${uid(id)}',${row.company ? `'${row.company}'` : 'null'},'${row.environment}','${row.direction}','${row.standard ?? 'edifact'}','${row.family}','${row.code}','${row.receiver}','${row.app}',$wire$${row.raw}$wire$,
    ${row.related ? `'${row.related}'` : 'null'},'${row.direction === 'inbound' ? 'received' : 'queued'}',now(),encode(sha256(convert_to($wire$${row.raw}$wire$,'UTF8')),'hex'))`)
  return uid(id)
}

/** Ett inkommande original, med den skyddade raden från mottagningen. */
export async function original(db: PGlite, id: number, kind: 'Z04' | 'E66', input: Input = {}) {
  const company = input.company ?? CLIENT_A, environment = input.environment ?? 'production', own = EDIEL_ID[company], test = environment === 'test'
  const raw = kind === 'Z04'
    ? wire(PARTNER, input.agent ?? own, ref(id), PRODAT, 'PRODAT:D:97A:UN:E2SE6A', [`BGM+Z04+DOK${id}+9`, `NAD+FR+${PARTNER}`, `NAD+DO+${own}`], test)
    : wire(PARTNER, input.agent ?? own, ref(id), UTILTS, 'UTILTS:D:02B:UN:E5SE5A', [`BGM+E66+DOK${id}+9`, `NAD+MS+${PARTNER}`, `NAD+MR+${own}`, `IDE+24+TX${id}`], test)
  await insert(db, id, { company: input.owner === undefined ? company : input.owner, environment, direction: 'inbound', family: kind === 'Z04' ? 'PRODAT' : 'UTILTS', code: kind, receiver: input.agent ?? own, app: kind === 'Z04' ? PRODAT : UTILTS, raw })
  const custody = input.custody === undefined ? company : input.custody
  if (custody) await seed(db, `
    insert into gridex_ediel_technical_ack.sources(source_message_id,source_company_id,company_id,environment,payload_sha256,observed_at,status,evidence)
      select id,company_id,'${custody}',environment,${input.sha ? `'${input.sha}'` : 'immutable_payload_hash'},now(),'${input.status ?? 'ready'}','{}' from ediel_messages where id='${uid(id)}';
    insert into gridex_ediel_technical_ack.replies(source_message_id,company_id,environment,payload_sha256,canonical_assessment_id,evidence)
      select id,'${custody}',environment,immutable_payload_hash,'${uid(9000 + id)}',jsonb_build_object('syntaxDecision','accepted','originalUNB',gridex_ediel_technical_ack.envelope(raw_payload)) from ediel_messages where id='${uid(id)}'`)
  return uid(id)
}

export const RESPONSES = ['CONTRL', 'APERAK', 'UTILTS_ERR', 'UTILTS/ERR'] as const
export type Response = (typeof RESPONSES)[number]
/** Vilket original svaret hör till: PRODAT får APERAK, UTILTS får UTILTS-ERR, båda får CONTRL. */
export const originalFor = (kind: Response) => (kind.startsWith('UTILTS') ? 'E66' : 'Z04') as 'Z04' | 'E66'

/** Ett svar i kön på originalet med nummer `source`. En CONTRL har samma applikationsreferens som originalet. */
export async function response(db: PGlite, id: number, kind: Response, source: number, input: Input & { related?: string | null } = {}) {
  const company = input.company ?? CLIENT_A, environment = input.environment ?? 'production', own = EDIEL_ID[company], test = environment === 'test'
  const { rows } = await db.query<{ app: string }>('select application_reference as app from ediel_messages where id=$1', [uid(source)])
  const app = kind.startsWith('UTILTS') ? UTILTS : kind === 'CONTRL' ? rows[0]?.app ?? PRODAT : PRODAT
  const raw = kind === 'CONTRL' ? wire(input.agent ?? own, PARTNER, ref(id), app, 'CONTRL:2:2:UN', [`UCI+${ref(source)}+${PARTNER}:14+${input.agent ?? own}:14+1`], test)
    : kind === 'APERAK' ? wire(input.agent ?? own, PARTNER, ref(id), app, 'APERAK:D:96A:UN:E2SE6A', [`BGM++SVAR${id}+34`, `RFF+ACW:DOK${source}`, `NAD+FR+${own}`, `NAD+DO+${PARTNER}`, 'ERC+100'], test)
      : wire(input.agent ?? own, PARTNER, ref(id), app, 'UTILTS:D:02B:UN:E5SE5A', [`BGM+ERR+SVAR${id}+9`, `NAD+MS+${own}`, `NAD+MR+${PARTNER}`, `IDE+24+SVARTX${id}`, `RFF+TN:TX${source}`, `RFF+E66:DOK${source}`], test)
  const [family, code] = kind === 'UTILTS/ERR' ? ['UTILTS', 'ERR'] : [kind, kind === 'UTILTS_ERR' ? 'ERR' : kind]
  const message = await insert(db, id, { company, environment, direction: 'outbound', family, code, receiver: PARTNER, app, raw, related: input.related === undefined ? uid(source) : input.related })
  if (kind === 'CONTRL') await seed(db, `insert into gridex_ediel_wire_namespace.coverage(source_message_id,payload_sha256,company_id,environment) select id,immutable_payload_hash,company_id,environment from ediel_messages where id='${message}'`)
  return message
}

/** Ett affärsmeddelande i kön. `stored` är typen som sparas; filen är alltid affären. */
export async function business(db: PGlite, id: number, code: 'Z03' | 'Z13', input: Input & { stored?: [string, string]; related?: string | null } = {}) {
  const company = input.company ?? CLIENT_A, environment = input.environment ?? 'production', own = EDIEL_ID[company]
  const raw = wire(own, PARTNER, ref(id), PRODAT, 'PRODAT:D:97A:UN:E2SE6A', [`BGM+${code}+DOK${id}+9`, `NAD+FR+${own}`, `NAD+DO+${PARTNER}`], environment === 'test')
  const [family, stored] = input.stored ?? ['PRODAT', code]
  return insert(db, id, { company, environment, direction: 'outbound', family, code: stored, receiver: PARTNER, app: PRODAT, raw, related: input.related })
}

/** Raden i utkorgen. Egna fält kan märkas fel; de ska aldrig avgöra något. */
export async function queue(db: PGlite, id: number, message: string, input: { family?: string; code?: string; outcome?: string; status?: string; lockedBy?: string; reason?: string; source?: string } = {}) {
  await seed(db, `insert into ediel_outbox(id,company_id,ediel_message_id,source_message_id,status,lock_key,message_family,message_code,ack_outcome,environment,immutable_payload_hash,locked_by,locked_at,current_send_attempt_id,blocked_reason,blocked_at,payload)
    select '${uid(id)}',company_id,id,${input.source ? `'${input.source}'` : 'null'},'${input.status ?? 'queued'}','kö-${id}','${input.family ?? '$'}','${input.code ?? '$'}',${input.outcome ? `'${input.outcome}'` : 'null'},environment,immutable_payload_hash,
      ${input.lockedBy ? `'${input.lockedBy}',now()` : 'null,null'},'${uid(100_000 + id)}',${input.reason ? `'${input.reason}',now()` : 'null,null'},'{}' from ediel_messages where id='${message}';
    update ediel_outbox o set message_family=case o.message_family when '$' then m.message_family else o.message_family end,message_code=case o.message_code when '$' then m.message_code else o.message_code end from ediel_messages m where m.id=o.ediel_message_id and o.id='${uid(id)}'`)
  return uid(id)
}
