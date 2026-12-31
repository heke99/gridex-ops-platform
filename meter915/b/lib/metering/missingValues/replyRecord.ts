import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { MANUAL_MAILBOX_RECEIPT, readStoredManualMailboxReceipt, type ManualMailboxReceipt } from '../../inbound-mail/manualMailboxReceipt'
import { recordMissingValuesReply, type MissingValuesQuestion, type MissingValuesReply,
  type MissingValuesDecision } from './replies'

// Server adapter only. A transaction must keep the same connection. No raw fields are exposed to the UI.
type Tx = { query<T>(sql: string, values?: unknown[]): Promise<{ rows: T[] }> }
type Db = { transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> }
type Bound = { verifiedContact: string; authorized: boolean }
type Candidate = Omit<MissingValuesQuestion, keyof Bound> & {
  pointId: string; operationKey: string; decisionId: string
}
type Revalidate = (tx: Tx, question: Candidate) => Promise<Bound | null>
type Source = { source_state: string; mailbox: string; mailbox_company_id: string | null; company_id: string | null; customer_id: string | null
  grid_owner_id: string | null; received_at: string; extracted_payload: unknown; from_email: string; in_reply_to: string | null
  collision: boolean; provider_message_id: string | null; reference_message_ids: unknown
  customer_site_id: string | null; metering_point_id: string | null; eligible: boolean }

// Hash the locked source inside PostgreSQL. All fields are covered, including MIME
// review flags, conflicting keys, stored verification, references, attachments and status.
// A new snapshot is required after any change. Never copy raw mail to the review API.
const sourceState = "encode(sha256(convert_to(to_jsonb(m)::text,'UTF8')),'hex')"

type Inbox = {
  environment: string; company_id: string | null; from_email: string | null
  imap_host: string | null; imap_port: number | null; imap_username: string | null; imap_folder: string | null
  scan: { version: number; mailbox_fingerprint: string; uid_validity: string; last_scanned_uid: number } | null
}

// Same canonical order, defaults and case rules as manualMailboxPoller. Never read credentials.
// A completed poll must still attest this mailbox, folder and UID generation. No IMAP connection.
async function currentInbox(tx: Tx, receipt: ManualMailboxReceipt, company: string | null, environment: string) {
  const { rows } = await tx.query<Inbox>(`select environment, company_id, from_email,
    imap_host, imap_port, imap_username, imap_folder, metadata->'manual_imap_scan' as scan
    from public.manual_communication_mailboxes where id::text=$1 and is_active and is_verified
      and company_id is not distinct from $2::uuid and environment=$3 for share`,
  [receipt.mailboxId,company,environment])
  const account = rows[0]
  if (rows.length !== 1 || !account.scan) return false
  const host = account.imap_host?.trim().toLowerCase()
  const username = account.imap_username?.trim() || account.from_email?.trim()
  const port = account.imap_port ?? 993
  const folder = account.imap_folder?.trim() || 'INBOX'
  if (!host || !username || (account.from_email?.trim() || username).toLowerCase() !== receipt.mailbox) return false
  const fingerprint = createHash('sha256').update(JSON.stringify([
    host, port, username, folder, account.environment, account.company_id,
  ])).digest('hex')
  const scan = account.scan
  return receipt.mailboxFingerprint === fingerprint && scan.version === 1 && scan.mailbox_fingerprint === fingerprint &&
    scan.uid_validity === receipt.uidValidity && Number.isInteger(scan.last_scanned_uid) &&
    scan.last_scanned_uid >= receipt.uid && scan.last_scanned_uid <= 0xffff_ffff
}

async function lockCandidates(tx: Tx, environment: string, refs: readonly string[], threads: readonly (string|null)[]) {
  const raw = await tx.query<Candidate>(`select q.id::text as "questionId",
    q.company_id::text as "companyId", q.customer_id::text as "customerId", q.grid_owner_id::text as "gridOwnerId",
    q.environment, q.point_id::text as "pointId", d.step as "deliveryStep", q.facility_id as "facilityId", q.case_number as "caseNumber", q.closed_at is null as open,
    d.operation_key as "operationKey",d.decision_id::text as "decisionId",
    d.mailbox_id as "mailboxId",d.message_id as "sentMessageId",d.recipient as "sentTo",
    to_char(q.period_start at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "periodStart",
    to_char(q.period_end at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "periodEnd",
    to_char(d.sent_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "sentAt"
    from gridex_missing_values.question q join gridex_missing_values.delivery d on d.question_id=q.id
    where q.environment=$1 and d.sent_at is not null and d.step in ('email','reminder')
      and (q.case_number=any($2::text[]) or d.message_id=any($3::text[]))
    order by q.id,d.step for update of q,d`,[environment,refs,threads])
  const rows: (Candidate & { site: string | null })[] = []
  for (const q of raw.rows) {
    const point = await tx.query<{ site: string }>(`select c.id::text as site from public.metering_points p
      join public.customer_sites c on c.id=coalesce(p.customer_site_id,p.site_id)
      where p.id=$1 and p.company_id=$2 and c.company_id=$2 and p.customer_id=$3 and c.customer_id=$3
        and p.grid_owner_id=$4 and (c.grid_owner_id is null or c.grid_owner_id=$4)
        and p.normalized_metering_point_id=$5 and (c.normalized_facility_id is null or c.normalized_facility_id=$5)
        and (p.site_facility_id is null or public.gridex_normalize_facility_id(p.site_facility_id)=$5)
        and (p.customer_site_id is null or p.customer_site_id=p.site_id)
      for share of p,c`,[q.pointId,q.companyId,q.customerId,q.gridOwnerId,q.facilityId])
    rows.push({ ...q, site: point.rows.length === 1 ? point.rows[0].site : null })
  }
  return rows
}

type Link = MissingValuesDecision['matches'][number]
function reviewDigest(state: string, candidates: Awaited<ReturnType<typeof lockCandidates>>, links: readonly Link[]) {
  // Include all competing deliveries and the exact mapping from row to question.
  const linkage = links.map(r => [r.row,r.questionId,r.customerId,r.companyId,r.gridOwnerId])
  return createHash('sha256').update(JSON.stringify([state,candidates,linkage])).digest('hex')
}

export async function persistMissingValuesReply(db: Db, mail: MissingValuesReply, verify: Revalidate) {
  return recordMissingValuesReply(mail, {
    record(id, decide) {
      return db.transaction<MissingValuesDecision>(async tx => {
        // Advisory claim locks require a fresh statement snapshot after waiting.
        const isolation = await tx.query<{ level: string }>("select current_setting('transaction_isolation') as level")
        if (isolation.rows[0]?.level !== 'read committed') throw new Error('mail_transaction_isolation')
        const { environment, inReplyTo } = mail
        const msg = mail[MANUAL_MAILBOX_RECEIPT]
        await tx.query("set local time zone 'UTC'")
        const row = await tx.query<Source>(`select ${sourceState} as source_state, mailbox, mailbox_company_id, company_id, customer_id, grid_owner_id,
          received_at::text, extracted_payload, from_email, in_reply_to, provider_message_id,
          customer_site_id, metering_point_id, reference_message_ids,
          (resolution_status in ('unmatched','matched') and processing_state in ('received','unmatched','matched')
            and request_id is null and coalesce(extracted_payload->>'mime_requires_review','false')='false'
            and not (correlation_evidence ?| array['customer_identity_review_reasons','source_review_reasons'])
            and (not (extracted_payload ? 'sender_verification') or extracted_payload->'sender_verification'=$2::jsonb)) as eligible,
          coalesce(correlation_evidence->>'source_collision','false')<>'false' as collision
          from public.manual_inbound_messages m where id=$1 for update`, [id, JSON.stringify(mail.senderVerification)])
        const s = row.rows[0]
        const receipt = s && readStoredManualMailboxReceipt({ payload:s.extracted_payload,
          receivedAt:s.received_at, sourceFingerprint:mail.sourceFingerprint })
        if (!msg || !receipt || receipt.rawSha256 !== msg.rawSha256 || receipt.mailboxId !== msg.mailboxId ||
            receipt.mailboxFingerprint !== msg.mailboxFingerprint || receipt.uidValidity !== msg.uidValidity ||
            receipt.uid !== msg.uid || receipt.receivedAt !== msg.receivedAt || s.mailbox !== mail.mailbox ||
            s.mailbox_company_id !== mail.mailboxCompanyId || s.from_email !== mail.fromEmail ||
            s.in_reply_to !== inReplyTo || s.collision !== mail.sourceCollision ||
            (s.provider_message_id && s.provider_message_id !== mail.messageId)) throw new Error('mail_evidence_changed')
        const old = await tx.query<{source_digest:string;environment:string}>(
          'select source_digest,environment from gridex_missing_values.receipt where inbound_id=$1',[id])
        if (old.rows.length) {
          if (old.rows[0].source_digest !== msg.rawSha256 || old.rows[0].environment !== environment) throw new Error('mail_source_changed')
          return { status:'duplicate', matches:[], unlinked:[] }
        }
        // A shared mailbox does not establish a tenant. Recheck the actual IMAP account.
        const sourceOk = s.eligible === true && receipt.mailbox === msg.mailbox &&
          await currentInbox(tx,receipt,s.mailbox_company_id,environment) && s.provider_message_id === mail.messageId &&
          isDeepStrictEqual(s.reference_message_ids, mail.references)
        // Every matching case and sent thread, including competing tenants, must be present in this snapshot.
        const refs = mail.extraction.caseNumbers
        const candidates = await lockCandidates(tx, environment, refs, [inReplyTo,...mail.references])
        const questions: MissingValuesQuestion[] = []
        for (const q of candidates) {
          const bound = sourceOk && q.site !== null &&
            (s.metering_point_id === null || s.metering_point_id === q.pointId) &&
            (s.customer_site_id === null || s.customer_site_id === q.site) ? await verify(tx, q) : null
          questions.push({ ...q, verifiedContact:bound?.verifiedContact ?? '',
            authorized:bound?.authorized === true && (!s.company_id || s.company_id===q.companyId)
              && (!s.customer_id || s.customer_id===q.customerId) && (!s.grid_owner_id || s.grid_owner_id===q.gridOwnerId) })
        }
        const companyId = questions[0]?.companyId
        if (companyId) {
          await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', ['missing-values/ordinal/'+environment+'/'+companyId])
        }
        const count = companyId && (await tx.query<{n:number}>(`select count(*)::int as n
          from gridex_missing_values.eligible_initial_review where environment=$1 and company_id=$2`,[environment,companyId])).rows[0].n
        const reviewed = companyId && typeof count==='number' ? { companyId, environment, count } : null
        const snapshot = { questions, complete:sourceOk, reviewed, seen:new Set<string>() }
        const initial = decide(snapshot)
        // The adapter locks only candidate keys in canonical order, including file hashes across companies.
        const keys = [...new Set(initial.claim)].sort()
        for (const digest of keys) {
          await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))',[digest])
        }
        const used = await tx.query<{digest:string}>(
          'select digest from gridex_missing_values.claim where digest=any($1::text[])',[keys])
        snapshot.seen = new Set(used.rows.map(v=>v.digest))
        const { decision, claim } = decide(snapshot)
        if (claim.some(k => !keys.includes(k))) throw new Error('mail_claim_changed')
        const reason = decision.status==='manual' ? decision.reason : null
        const first = decision.matches[0]
        const eligible = decision.status === 'matched' || reason === 'initial_review'
        const ordinal = eligible && first && (await tx.query<{n:number}>(`select coalesce(max(answer_ordinal),0)+1 as n
          from gridex_missing_values.receipt where company_id=$1 and environment=$2`,[first.companyId,environment])).rows[0].n
        await tx.query(`insert into gridex_missing_values.receipt
          (inbound_id,environment,source_digest,decision,reason,company_id,grid_owner_id,expected_rows,answer_ordinal,review_digest,initial_rows)
          values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,[id,environment,msg.rawSha256,decision.status,reason,
          first?.companyId ?? null,first?.gridOwnerId ?? null,decision.matches.length,ordinal || null,
          reason==='initial_review' ? reviewDigest(s.source_state,candidates,decision.matches) : null,
          reason==='initial_review' ? JSON.stringify(reviewRows(decision.matches,candidates,inReplyTo,receipt.mailboxId)) : null])
        for (const key of claim) {
          await tx.query('insert into gridex_missing_values.claim(digest,inbound_id) values($1,$2)', [key,id])
        }
        for (const link of decision.matches) {
          await tx.query(`insert into gridex_missing_values.answer_row(inbound_id,environment,row_index,question_id,company_id,grid_owner_id,customer_id)
            values($1,$2,$3,$4,$5,$6,$7)`,[id,environment,link.row,link.questionId,link.companyId,link.gridOwnerId,link.customerId])
        }
        if (reason) await tx.query('insert into gridex_missing_values.review(inbound_id,reason) values($1,$2)',[id,reason])
        // A matched thread does not establish historical authority to use its values.
        if (decision.status==='matched' && environment==='production') {
          const hold=await tx.query("select 1 from gridex_missing_values.review where inbound_id=$1 and reason='question_history_unverified'",[id])
          if (hold.rows.length) return {status:'manual',reason:'question_history_unverified',matches:[],unlinked:[]}
        }
        return decision
      })
    },
  })
}

export type ReviewRow = {
  row: number
  questionId: string
  customerId: string
  gridOwnerId: string
  pointId: string
  facilityId: string
  periodStart: string
  periodEnd: string
  caseNumber: string
}
function reviewRows(links: readonly Link[], candidates: Awaited<ReturnType<typeof lockCandidates>>,
  target: string | null, mailboxId: string): ReviewRow[] {
  return links.map(({row,questionId,customerId,gridOwnerId,companyId}) => {
    const [q, other] = candidates.filter(x => x.questionId === questionId && x.sentMessageId === target)
    if (other || !q?.site || !q.open || q.companyId !== companyId || q.customerId !== customerId ||
      q.gridOwnerId !== gridOwnerId || q.mailboxId !== mailboxId) throw Error('review_rows_changed')
    return {row,questionId,customerId,gridOwnerId,pointId:q.pointId,facilityId:q.facilityId,
      periodStart:q.periodStart,periodEnd:q.periodEnd,caseNumber:q.caseNumber}
  })
}

type ReviewedMail = { inboundId: string; companyId: string; rawSha256: string; rows: readonly ReviewRow[] }

/** Server only. The callback must recheck the authenticated human, permission and current
 * mandate for each locked row. The displayed rows and immutable receipt must still match.
 * No raw content, edits to measurements, billing decision or closure here. */
export async function checkInitialMissingValuesReview(tx: Tx, shown: ReviewedMail,
  authorize: (tx: Tx, row: ReviewRow & { companyId: string; sender: string; mailboxId: string }) => Promise<string | null>) {
    await tx.query("set local time zone 'UTC'")
    const isolation = await tx.query<{ level: string }>("select current_setting('transaction_isolation') as level")
    if (isolation.rows[0]?.level !== 'read committed') throw new Error('mail_transaction_isolation')
    const source = await tx.query<{
      expected_rows: number; source_state: string; review_digest: string; initial_rows: ReviewRow[]; in_reply_to: string
      from_email: string; reference_message_ids: string[]; mailbox_company_id: string | null
      extracted_payload: unknown; received_at: string; source_fingerprint: string
    }>(`select r.expected_rows,r.review_digest,r.initial_rows,${sourceState} as source_state,
        m.in_reply_to,m.from_email,m.reference_message_ids,m.mailbox_company_id,
        m.extracted_payload, m.received_at::text,m.extracted_payload->>'source_fingerprint' as source_fingerprint
      from gridex_missing_values.receipt r
      join public.manual_inbound_messages m on m.id=r.inbound_id
      join gridex_missing_values.review h on h.inbound_id=r.inbound_id and h.reason=r.reason
      where r.inbound_id=$1 and r.company_id=$2 and r.source_digest=$3 and r.environment='production'
        and r.reason='initial_review' and r.decision='manual' and r.answer_ordinal is not null
        and not exists(select from gridex_missing_values.rejected_initial_review d where d.inbound_id=r.inbound_id)
        and m.resolution_status in ('unmatched','matched') and m.processing_state in ('received','unmatched','matched')
        and m.request_id is null and coalesce(m.extracted_payload->>'mime_requires_review','false')='false'
        and coalesce(m.correlation_evidence->>'source_collision','false')='false'
        and not (m.correlation_evidence ?| array['customer_identity_review_reasons','source_review_reasons'])
        and (m.company_id is null or m.company_id=r.company_id)
        and (m.grid_owner_id is null or m.grid_owner_id=r.grid_owner_id)
        and m.extracted_payload#>>'{manual_automation,mailboxReceipt,rawSha256}'=r.source_digest
      for update of r,m,h`,[shown.inboundId,shown.companyId,shown.rawSha256])
    const current = source.rows[0]
    if (!shown.rows.length || source.rows.length !== 1 || current.expected_rows !== shown.rows.length) {
      throw Error('review_source_changed')
    }
    const receipt = readStoredManualMailboxReceipt({ payload:current.extracted_payload, receivedAt:current.received_at,
      sourceFingerprint:current.source_fingerprint })
    if (!receipt || !await currentInbox(tx,receipt,current.mailbox_company_id,'production')) throw Error('review_source_changed')
    const candidates = await lockCandidates(tx,'production',current.initial_rows.map(r => r.caseNumber),
      [current.in_reply_to,...current.reference_message_ids])
    const links = await tx.query<Link>(`select a.row_index as row, a.question_id::text as "questionId",
      a.customer_id::text as "customerId",a.grid_owner_id::text as "gridOwnerId",a.company_id::text as "companyId"
      from gridex_missing_values.answer_row a where a.inbound_id=$1 and a.company_id=$2 and a.environment='production'
      order by a.row_index for update`,[shown.inboundId,shown.companyId])
    if (links.rows.length !== shown.rows.length ||
        reviewDigest(current.source_state,candidates,links.rows) !== current.review_digest) throw Error('review_rows_changed')
    const rows = reviewRows(links.rows,candidates,current.in_reply_to,receipt.mailboxId)
    if (!isDeepStrictEqual(rows,current.initial_rows) || !isDeepStrictEqual(rows,shown.rows)) throw Error('review_rows_changed')
    let reviewer: string | null = null
    for (const link of rows) {
      const actor = await authorize(tx, { ...link, companyId:shown.companyId, sender:current.from_email, mailboxId:receipt.mailboxId })
      if (!actor || (reviewer && actor !== reviewer)) throw Error('review_not_authorized')
      reviewer = actor
    }
    if(!reviewer) throw Error("review_not_authorized")
    return reviewer
}

export async function confirmInitialMissingValuesReview(db: Db, shown: ReviewedMail,
  authorize: (tx: Tx, row: ReviewRow & { companyId: string; sender: string; mailboxId: string }) => Promise<string | null>) {
  return db.transaction(async tx => {
    const reviewer=await checkInitialMissingValuesReview(tx,shown,authorize)
    await tx.query(`insert into gridex_missing_values.verified_answer(inbound_id,row_index,company_id,environment,reviewer_id)
      select inbound_id,row_index,company_id,environment,$3 from gridex_missing_values.answer_row
      where inbound_id=$1 and company_id=$2 and environment='production' on conflict do nothing`,
    [shown.inboundId,shown.companyId,reviewer])
  })
}
