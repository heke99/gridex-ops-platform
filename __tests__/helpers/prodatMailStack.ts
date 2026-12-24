// Provstack för PRODAT som kommer med mejl: samma databas och bolag som för Z04A/Z04D, med regelprofiler för alla koder vi
// tar emot. Originalet sparas av den riktiga mejlfunktionen, så att databasens egna spärrar vid födelsen prövas.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { characteristic, line, qty, raw, type Parts } from '../fixtures/prodat-register'
import { inboundProdatKinds } from '../fixtures/prodat-inbound-intake-wires'
import { applyForwardMigration, isCaptured } from './forwardMigration'
import { insertMigrationReferenceRows } from './migrationReferenceRows'
import { guideOrderedFixtureBody } from './prodatGuideOrderedFixture'
import { clientB as esco, MAILBOX, NETWORK, OPS_ADDRESS, ownPoint, quietly, startSupplyReceptionStack, type Company } from './supplyReceptionStack'

const SUPPLY = '20261227000000_ediel_supply_reception.sql'

/** Alla mottagna koder får profil och förmåga. Z04A och Z04D finns redan i grundstacken. */
export async function startProdatMailStack(migrations: readonly string[]): Promise<PGlite> {
  return startSupplyReceptionStack(async db => {
    // Fångsten kan vara tagen innan den lägre numrerade migreringen kom in. Då körs filen som den är.
    const [known] = (await db.query<{ n: number }>(`select count(*)::int n from pg_proc where proname='supply_reception_period_v1'`)).rows
    if (isCaptured(SUPPLY) && !known.n) await db.exec(readFileSync(`supabase/migrations/${SUPPLY}`, 'utf8'))
    else await applyForwardMigration(db, SUPPLY)
    for (const name of migrations) await applyForwardMigration(db, name)
  }).then(async db => {
    // Den skyddade negativa mottagningen läser den frysta anvisningen.
    await insertMigrationReferenceRows(db, ['gridex_ediel_common_header.source_editions', 'gridex_ediel_header_negative_birth.guide_extensions'])
    for (const kind of inboundProdatKinds.filter(item => !(item.code === 'Z04' && ['A', 'D'].includes(item.subtype)))) {
      await db.query(`insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
        select id,$1,$2,'inbound','synthetic','PRODAT:'||$1||':'||$2||':26.A:r3',$3::jsonb,true from ediel_rule_packs where family='PRODAT' and guide_version='26.A'`,
      [kind.code, kind.subtype, JSON.stringify({ family: 'PRODAT', source: 'canonical-db-rule-pack', senderRole: 'grid_owner', receiverRole: 'supplier', messageCode: kind.code,
        guideVersion: '26.A', guideRevision: '3', canonicalDirection: 'inbound', transactionSubtype: kind.subtype, reasonForTransaction: kind.reason })])
      await db.query(`insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,builder_ready,validator_ready,ack_ready,state_machine_ready)
        select id,$1,$2,'inbound',true,true,true,true,true from ediel_rule_packs where family='PRODAT' and guide_version='26.A'`, [kind.code, kind.subtype])
    }
    // Uppdragsbolag B är också energitjänsteföretag och svarar här på DGI.
    await quietly(db, `insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${esco.id}','test','${esco.actor}','energy_service_company',now()-interval '1 day');
      insert into ediel_actor_settings(company_id,environment,actor_name,actor_ediel_id,ediel_id,actor_role) values ('${esco.id}','test','${esco.key}','${esco.ediel}','${esco.ediel}','energy_service_company');
      update ediel_route_profiles set application_reference='23-DGI-PRODAT' where id='${esco.profile}'`)
    return db
  })
}

export type MailObject = {
  /** Fält 223. `null` = hela gruppen saknas. */
  reason: string | null
  /** Fält 209. `null` = anläggningen saknas. */
  point?: string | null
  /** Fält 258 (C829) som i filen, t.ex. `1:1`. */
  register?: string
  /** Fält 226. Utan värde får raden en egen referens. */
  references?: readonly string[]
}
export type MailWire = { code: string; objects: readonly MailObject[]; reference?: string; application?: string; start?: string }

function objectLine(own: MailObject, index: number): Parts {
  const point = own.point === undefined ? ownPoint(index) : own.point, number = String(index + 1), register = own.register ? [own.register.split(':')] : []
  if (point !== null) return [...line(number, point, undefined, '9'), ...register]
  return register.length ? ['LIN', number, '', '', ...register] : ['LIN', number]
}
/** Z14N har bara skälet till avslaget. De andra bär kunden, området, medgivandet och dess slut. */
function permissionObject(code: string, own: MailObject, index: number, reference: string): Parts[] {
  const refused = own.reason === 'Z96'
  return [objectLine(own, index), ...(refused ? [] : [['DTM', ['693', '202601010000', '203']], ['DTM', ['164', '202612010000', '203']]] as Parts[]),
    ...(own.reason === null ? [] : characteristic('Z13', own.reason)), ...characteristic('Z23', refused ? 'A76' : code === 'Z15' ? 'A74' : 'A75'),
    ...(code === 'Z15' ? characteristic('Z25', 'E37') : []), ...(refused ? [] : [['RFF', ['Z05', 'TES']], ['RFF', ['Z09', `GRANT-${reference}-${index + 1}`]]] as Parts[]),
    ...(own.references ?? [`${reference}-${index + 1}`]).map((value): Parts => ['RFF', ['LI', value]]),
    ...(refused ? [] : [['NAD', 'UD', ['199001011234', 'SE2', '260'], '', 'Synthetic Customer', 'Street', 'City', '', '12345', 'SE']] as Parts[])]
}

/** Hel fil från nätet till bolaget med alla uppgifter som koden kräver, så att bara det prövade felet finns. */
export function mailWire(c: Company, input: MailWire): string {
  const reference = input.reference ?? `P${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`, start = input.start ?? '202702010000'
  const { code } = input, application = input.application ?? (code === 'Z14' || code === 'Z15' ? '23-DGI-PRODAT' : '23-DDQ-PRODAT')
  const party = (role: string, id: string): Parts => ['NAD', role, [id, '160', 'SVK'], '', '', '', '', '', '', 'SE']
  const body: Parts[] = [party('FR', NETWORK), party('DO', c.ediel), ...input.objects.flatMap((own, index): Parts[] => {
    const point = own.point === undefined ? ownPoint(index) : own.point, number = String(index + 1), id = point ?? ownPoint(index)
    if (code === 'Z14' || code === 'Z15') return permissionObject(code, own, index, reference)
    const lin = objectLine(own, index)
    const end = code === 'Z05'
    return [lin, ['DTM', [end ? '93' : '92', start, '203']], ...(end ? [] : [['DTM', ['354', '15', '806']] as Parts, qty('1000')]),
      ...(own.reason === null ? [] : characteristic('Z13', own.reason)),
      ...(end ? [] : [...characteristic('Z04', code === 'Z02' ? 'Z03' : 'Z03'), ...characteristic('Z07', 'Z12'), ...characteristic('Z12', 'D', 3), ...characteristic('Z15', 'Z32'),
        ['CCI', '', 'Z14'] as Parts, ['CAV', ['', '', '', 'L639Q']] as Parts, ...characteristic('Z02', '1', 3), ...characteristic('Z05', '6', 3), ...characteristic('Z16', '111', 3),
        ['RFF', ['MG', `METER-${id}`]] as Parts]),
      ['RFF', ['Z05', 'TES']], ...(own.references ?? [`${reference}-${number}`]).map((value): Parts => ['RFF', ['LI', value]]),
      ['NAD', 'UD', ['199001011234', 'SE2', '260'], '', 'Synthetic Customer', 'Street', 'City', '', '12345', 'SE'],
      ['NAD', 'IT', [id, '', '9'], '', '', 'Street', 'Town', '', '12345', 'SE'], ['NAD', 'Z02', ['99876', '160', 'SVK']]]
  })]
  return raw(guideOrderedFixtureBody(body), code)
    .replace("+S+R+260917:1200+I++23-DDQ-PRODAT'", `+${NETWORK}:14+${c.ediel}:14+261222:1200+${reference}++${application}++1++1'`)
    .replace('UNH+M+', `UNH+${reference}+`).replace(/UNT\+(\d+)\+M'/, `UNT+$1+${reference}'`).replace("UNZ+1+I'", `UNZ+1+${reference}'`)
    .replace(`BGM+${code}+D+`, `BGM+${code}+${reference}+`).replace('DTM+137:202609171200:203', 'DTM+137:202612221200:203')
}

/** Lägger mejlet i den gemensamma inkorgen och låter den riktiga funktionen spara originalet. `null` = originalet nekades. */
export async function mailIn(db: PGlite, c: Company, wire: string, receivedAt = new Date().toISOString()): Promise<string | null> {
  const { parseInboundEmailContent } = await import('@/lib/inbound-mail/edielEmailParser')
  const { createInboundEdielMessage } = await import('@/lib/inbound-mail/inboundStatusUpdater')
  const parsed = parseInboundEmailContent({ attachmentText: wire })
  if (!parsed) throw Error('synthetic_mail_not_parsed')
  const mail = randomUUID(), parse = randomUUID(), q = (value: string | null | undefined) => value == null ? 'null' : `'${value.replaceAll("'", "''")}'`
  await quietly(db, `insert into inbound_email_messages(id,company_id,mailbox_id,environment,internet_message_id,received_at,from_address,to_address,raw_email,raw_edifact_payload,processing_status,match_status)
    values (${q(mail)},${q(c.id)},${q(MAILBOX)},'test',${q(`${mail}@example.invalid`)},${q(receivedAt)},'sender@example.invalid',${q(OPS_ADDRESS)},${q(wire)},${q(wire)},'received','matched');
    insert into inbound_ediel_parse_results(id,company_id,inbound_email_message_id,message_family,message_code,interchange_reference,sender_ediel_id,receiver_ediel_id,application_reference,parse_status,raw_payload)
    values (${q(parse)},${q(c.id)},${q(mail)},'PRODAT',${q(parsed.messageCode)},${q(parsed.interchangeReference)},${q(parsed.senderEdielId)},${q(parsed.receiverEdielId)},${q(parsed.applicationReference)},'parsed',${q(wire)})`)
  return createInboundEdielMessage({ companyId: c.id, actorUserId: c.actor, environment: 'test', inboundEmailMessageId: mail, parseResultId: parse, parsed })
}
