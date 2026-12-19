// scenarios: EDIEL02.01, EDIEL02.02 (originals half), EDIEL02.06 (MIME/UNA half).
// The product's ordinary poller (pollEdielMailbox / processQueuedInboundProcessingJobs) reads a GreenMail mailbox over verified IMAPS
// (resolveImapTls, rejectUnauthorized) and stores through the real PostgreSQL intake RPC. Mails are delivered over verified SMTPS.
// Findings F4/F5 were found by this suite and are fixed in lib/inbound-mail. Not covered here (BLOCKERAD, needs the canonical received-source chain): the conflict signal on a later changed original,
// the mirrored syntax ACK for a wrong UNT, EDIEL02.03 / 02.04 / E21 business ordering.
import {randomUUID} from 'node:crypto'
import {describe, expect, it, vi} from 'vitest'
vi.mock('server-only', () => ({}))
import {pollEdielMailbox, processQueuedInboundProcessingJobs} from '@/lib/inbound-mail/edielMailboxPoller'
import {loadMailbox, lit, makeImapRetriesDue, seedPollMailbox, sha256, sql} from './helpers/natMailFixture'

const wire = (ref: string, qty = '12', una = "UNA:+.? '", s = {c: ':', e: '+', t: "'"}) =>
  `${una}UNB${s.e}UNOC${s.c}3${s.e}7350000000001${s.c}ZZ${s.e}7350000000002${s.c}ZZ${s.e}260630${s.c}2100${s.e}${ref}${s.e}${s.e}23-X${s.e}${s.e}${s.e}1${s.e}1${s.t}UNH${s.e}1${s.e}UTILTS${s.c}D${s.c}02B${s.c}UN${s.c}E5SE5A${s.t}BGM${s.e}E66${s.c}${s.c}260${s.e}X1${s.e}9${s.t}QTY${s.e}136${s.c}${qty}${s.t}UNT${s.e}4${s.e}1${s.t}UNZ${s.e}1${s.e}${ref}${s.t}`
const mails = (companyId: string) => sql<Array<{id: string; sha: string; ic: string | null; snd: string | null; st: string; reason: string; ms: string; mp: {classification?: string} | null}>>(
  `SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'sha',raw_message_sha256,'ic',interchange_reference,'snd',sender_ediel_id,'st',processing_status,'reason',dedupe_reason,'ms',match_status,'mp',match_payload) ORDER BY created_at),'[]')
   FROM public.inbound_email_messages WHERE company_id=${lit(companyId)}`)
const jobs = (companyId: string) => sql<Array<{mail: string; status: string}>>(
  `SELECT coalesce(jsonb_agg(jsonb_build_object('mail',inbound_email_message_id,'status',status)),'[]') FROM public.inbound_processing_jobs WHERE company_id=${lit(companyId)}`)
const poll = async (mailboxId: string) => pollEdielMailbox({mailbox: await loadMailbox(mailboxId), trackUids: true})

describe('EDIEL02.01 exact retake of the same IMAP message', () => {
  it('a failure when the processing job is first written loses nothing: the retake (once due) stores the one original and its one job, later polls add nothing', async () => {
    const inbox = seedPollMailbox()
    const {mailboxId, companyId} = inbox
    await inbox.purgeMailbox()
    sql(`CREATE OR REPLACE FUNCTION public.natmail_fail_job() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
        IF NEW.company_id='${companyId}' AND NOT EXISTS(SELECT 1 FROM public.ediel_mailboxes WHERE id='${mailboxId}' AND metadata ? 'natmail_job_ok') THEN
          RAISE EXCEPTION 'natmail_injected_job_write_failure' USING ERRCODE='XX001'; END IF; RETURN NEW; END $f$;
      DROP TRIGGER IF EXISTS natmail_fail_job ON public.inbound_processing_jobs;
      CREATE TRIGGER natmail_fail_job BEFORE INSERT ON public.inbound_processing_jobs FOR EACH ROW EXECUTE FUNCTION public.natmail_fail_job(); SELECT to_jsonb(true)`)
    try {
      await inbox.deliverRaw(inbox.edifactMail({messageId: `${randomUUID()}@example.invalid`, edifact: wire('RTK000000001')}))
      const first = await poll(mailboxId)
      expect(first).toMatchObject({outcome: 'partial', stored: 0, errors: ['imap_storage_sqlstate_XX001']})
      // atomic intake: neither a bare original nor a bare job survives the failed write
      expect(mails(companyId)).toEqual([]); expect(jobs(companyId)).toEqual([])
      // the retry is scheduled, not hot-looped: an immediate poll fetches nothing
      expect(await poll(mailboxId)).toMatchObject({fetched: 0, stored: 0})
      sql(`UPDATE public.ediel_mailboxes SET metadata=metadata||'{"natmail_job_ok":true}' WHERE id=${lit(mailboxId)}; SELECT to_jsonb(true)`)
      makeImapRetriesDue(mailboxId)
      const retake = await poll(mailboxId)
      expect(retake).toMatchObject({outcome: 'complete', fetched: 1, stored: 1, deduped: 0, errors: []})
      expect(mails(companyId)).toHaveLength(1)
      expect(jobs(companyId)).toEqual([{mail: mails(companyId)[0].id, status: 'queued'}])
      for (let i = 0; i < 2; i++) expect(await poll(mailboxId)).toMatchObject({fetched: 0, stored: 0, deduped: 0})
      expect(mails(companyId)).toHaveLength(1); expect(jobs(companyId)).toHaveLength(1)
      // not marked Seen before the business receipt exists
      expect((await inbox.readMailbox()).map(m => m.flags.includes('\\Seen'))).toEqual([false])
    } finally { sql(`DROP TRIGGER IF EXISTS natmail_fail_job ON public.inbound_processing_jobs; DROP FUNCTION IF EXISTS public.natmail_fail_job(); SELECT to_jsonb(true)`) }
  })

  it('re-reading the same stored message dedupes to the existing original and creates no second job', async () => {
    const inbox = seedPollMailbox()
    const {mailboxId, companyId} = inbox
    await inbox.purgeMailbox()
    await inbox.deliverRaw(inbox.edifactMail({messageId: `${randomUUID()}@example.invalid`, edifact: wire('RTK000000002')}))
    expect(await poll(mailboxId)).toMatchObject({stored: 1, deduped: 0})
    const again = await pollEdielMailbox({mailbox: await loadMailbox(mailboxId), trackUids: false}) // unscheduled read of the same unseen UID
    expect(again).toMatchObject({fetched: 1, stored: 0, deduped: 1})
    expect(again.dedupedInboundEmailMessageIds).toEqual([mails(companyId)[0].id])
    expect(mails(companyId)).toHaveLength(1); expect(jobs(companyId)).toHaveLength(1)
  })

  it('an exact retake repairs a processing job that went missing for a stored original, once (F5)', async () => {
    const inbox = seedPollMailbox()
    const {mailboxId, companyId} = inbox
    await inbox.purgeMailbox()
    await inbox.deliverRaw(inbox.edifactMail({messageId: `${randomUUID()}@example.invalid`, edifact: wire('RTK000000003')}))
    await poll(mailboxId)
    sql(`DELETE FROM public.inbound_processing_jobs WHERE company_id=${lit(companyId)}; SELECT to_jsonb(true)`)
    await pollEdielMailbox({mailbox: await loadMailbox(mailboxId), trackUids: false})
    expect(jobs(companyId)).toHaveLength(1)
    await pollEdielMailbox({mailbox: await loadMailbox(mailboxId), trackUids: false})
    expect(jobs(companyId)).toHaveLength(1)
  })
})

describe('EDIEL02.02 two physical mails, different RFC Message-ID, same sender and interchange, changed EDIFACT', () => {
  it('both originals are kept with their own bytes and jobs; each physical delivery (own IMAP UID) is its own original', async () => {
    const inbox = seedPollMailbox()
    const {mailboxId, companyId} = inbox
    await inbox.purgeMailbox()
    const a = inbox.edifactMail({messageId: `${randomUUID()}@example.invalid`, edifact: wire('CNF000000001', '12')})
    const b = inbox.edifactMail({messageId: `${randomUUID()}@example.invalid`, edifact: wire('CNF000000001', '99')})
    await inbox.deliverRaw(a); await inbox.deliverRaw(b)
    const run = await poll(mailboxId)
    expect(run).toMatchObject({fetched: 2, stored: 2, deduped: 0, errors: []})
    const rows = mails(companyId)
    expect(rows).toHaveLength(2)
    expect(new Set(rows.map(r => r.sha)).size).toBe(2)
    expect(rows.map(r => r.ic)).toEqual(['CNF000000001', 'CNF000000001'])
    expect(rows.map(r => r.snd)).toEqual(['7350000000001', '7350000000001'])
    expect(jobs(companyId)).toHaveLength(2)
    // the stored bytes are the delivered bytes, byte for byte
    const stored = sql<string[]>(`SELECT coalesce(jsonb_agg(raw_edifact_payload ORDER BY created_at),'[]') FROM public.inbound_email_messages WHERE company_id=${lit(companyId)}`)
    expect(stored.map(sha256).sort()).toEqual([wire('CNF000000001', '12'), wire('CNF000000001', '99')].map(sha256).sort())
    // a re-delivery with the SAME RFC Message-ID is a new physical mail (new UID, own Received chain): kept as a third original, never merged.
    // The server's Received stamp has one-second resolution; wait past it so the re-delivery carries its own chain bytes.
    await new Promise(resolve => setTimeout(resolve, 1_100))
    await inbox.deliverRaw(a)
    expect(await poll(mailboxId)).toMatchObject({fetched: 1, stored: 1, deduped: 0})
    expect(mails(companyId)).toHaveLength(3)
    expect(new Set(mails(companyId).map(r => r.sha)).size).toBe(3)
  })
})

describe('EDIEL02.06 MIME and syntax at the physical original', () => {
  const head = (address: string, b: string) => `From: nat@example.invalid\r\nTo: ${address}\r\nSubject: S\r\nMessage-ID: <${randomUUID()}@example.invalid>\r\nDate: ${new Date().toUTCString()}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${b}"\r\n\r\n`
  const attachment = (b: string, w: string) => `--${b}\r\nContent-Type: application/edifact; name="m.edi"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="m.edi"\r\n\r\n${Buffer.from(w).toString('base64').replace(/(.{76})/g, '$1\r\n')}\r\n`

  it('a valid EDIFACT attachment inside a nested multipart is retained exactly and its identities are read', async () => {
    const inbox = seedPollMailbox()
    const {mailboxId, companyId} = inbox
    await inbox.purgeMailbox()
    const w = wire('NST000000001')
    await inbox.deliverRaw(head(inbox.address, 'OUT') + `--OUT\r\nContent-Type: text/plain\r\n\r\nhello\r\n--OUT\r\nContent-Type: multipart/mixed; boundary="IN"\r\n\r\n` + attachment('IN', w) + `--IN--\r\n--OUT--\r\n`)
    expect(await poll(mailboxId)).toMatchObject({stored: 1})
    expect(mails(companyId)).toMatchObject([{ic: 'NST000000001', snd: '7350000000001'}])
    expect(sql(`SELECT to_jsonb(raw_edifact_payload) FROM public.inbound_email_messages WHERE company_id=${lit(companyId)}`)).toBe(w)
    expect(sql(`SELECT to_jsonb(jsonb_build_object('n',count(*),'candidate',bool_and(is_edifact_candidate))) FROM public.inbound_email_attachments WHERE company_id=${lit(companyId)}`)).toEqual({n: 1, candidate: true})
  })

  it('a UNOC interchange with its own UNA service string advice (other separators) keeps its sender, interchange, family and code', async () => {
    const inbox = seedPollMailbox()
    const {mailboxId, companyId} = inbox
    await inbox.purgeMailbox()
    const w = wire('ALT000000001', '12', 'UNA*,.? "', {c: '*', e: ',', t: '"'})
    await inbox.deliverRaw(inbox.edifactMail({messageId: `${randomUUID()}@example.invalid`, edifact: w}))
    expect(await poll(mailboxId)).toMatchObject({stored: 1})
    expect(sql(`SELECT to_jsonb(jsonb_build_object('ic',interchange_reference,'snd',sender_ediel_id,'fam',message_family,'code',message_code,'raw',raw_edifact_payload)) FROM public.inbound_email_messages WHERE company_id=${lit(companyId)}`))
      .toEqual({ic: 'ALT000000001', snd: '7350000000001', fam: 'UTILTS', code: 'E66', raw: w})
  })

  it('a broken MIME mail with no delivery-status structure is quarantined as malformed MIME, not classified as a delivery status notification (F4)', async () => {
    const inbox = seedPollMailbox()
    const {mailboxId, companyId} = inbox
    await inbox.purgeMailbox()
    await inbox.deliverRaw(head(inbox.address, 'BRK') + `--BRK\r\nContent-Type: application/edifact\r\nContent-Transfer-Encoding: base64\r\n\r\n!!!notbase64!!!\r\n`)
    await poll(mailboxId)
    await processQueuedInboundProcessingJobs({environment: 'test', limit: 200})
    const [row] = mails(companyId)
    expect(row.mp?.classification).toBe('malformed_mime')
    expect(row.ms).toBe('mime_structure_quarantine')
    expect(row.st).toBe('manual_review')
  })
})
