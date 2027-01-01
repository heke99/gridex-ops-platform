// Rebuilds the exact pre-branch bodies of the invoice approval/consolidated-invoice
// functions from the genuine supabase/schema.sql capture, which already
// contains the forwards 20261202211000, 20261203000210, 20261203100100,
// 20261203100300, 20261203100400, 20261203100500 and 20261203100600. Each
// forward's own old/new literals are read from the unchanged migration file and
// reversed latest-first; every literal must occur exactly once, and every body must
// hash to the exact pre/post pin that forward itself guards, so any drift fails
// instead of producing a near match. Only these six bodies are replaced; the rest
// of the capture is returned unchanged.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const sha = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

type Step = { migration: string; old: string; new: string; before: string; after: string }

function literal(sql: string, tag: string): string {
  const parts = sql.split('$' + tag + '$')
  if (parts.length !== 3) throw new Error(`migration literal $${tag}$ must occur exactly once`)
  return parts[1]
}

const M = (name: string) => `supabase/migrations/${name}.sql`
const chains: Record<string, Step[]> = {
  'public.gridex_approve_invoice_export_item_v1': [
    { migration: M('20261203100100_invoice_approval_company_payment_terms'), old: 'old_1', new: 'new_1',
      before: '5057ae4975b4068ac73ded022d2423a3a287092325565e98505d07cac15eeccc', after: '38d1f68e4d72f790340886c29105b3b8be582be319b087d0cf069e3acf23c6b4' },
    { migration: M('20261202211000_invoice_approval_competing_draft_guard'), old: 'old', new: 'new',
      before: '3f4dcb4e8d1a52ad24a632b21cf9a4765b800768a8ddb3580853436dce965e91', after: '5057ae4975b4068ac73ded022d2423a3a287092325565e98505d07cac15eeccc' },
  ],
  'public.gridex_approve_invoice_test_item_v1': [
    { migration: M('20261203000210_invoice_test_approval_correction_gate'), old: 'old_0', new: 'new_0',
      before: '5c33027935432a7060bd3e638b01a08268dcb5bac634ab08a56b03a2d1c94950', after: 'a74c5529a6f934a821a16133b576da769b725867bd3f1b6323bf6d73910656d1' },
  ],
  'public.gridex_approve_consolidated_invoice_draft_v1': [
    { migration: M('20261203100400_invoice_payment_period_from_send_date'), old: 'a_old', new: 'a_new',
      before: '0c3b4a642de09fe3866d79d8b300454ba74148356b54f57307e048a435e81b43', after: '8e456c586f0029afa4290c1585664f41af1f5292f1862c064d4ad3120f38152c' },
  ],
  'public.gridex_finish_consolidated_invoice_v1': [
    { migration: M('20261203100600_invoice_consumer_due_day_documented_deviation'), old: 'f_old', new: 'f_new',
      before: '83faa79541d9b4f7e18c85b6ba526b2043418ba1aea24333d8dceda3b862adf3', after: '2c91beeb9ff15045e30071d01bb976b8e23bd74c3c2cff3d3bc5f2db4fa57980' },
    { migration: M('20261203100400_invoice_payment_period_from_send_date'), old: 'f_old', new: 'f_new',
      before: 'fba69eca00e595649f2b8d343158f4c861517bf45af3d19c49951d740d0fa599', after: '83faa79541d9b4f7e18c85b6ba526b2043418ba1aea24333d8dceda3b862adf3' },
  ],
  'public.gridex_prepare_consolidated_invoice_v1': [
    { migration: M('20261203100500_invoice_draft_required_payment_period'), old: 'r_old', new: 'r_new',
      before: 'e3dbd182e1a122b8017a7029e57fbe7b117282d2b9c223489980d5f5adc79fe9', after: '00625012b6169283bb1e90c0d54f16fd067e67dbb0632aa79fcac3e39bda4777' },
    { migration: M('20261203100300_consolidated_invoice_payment_terms_minimum'), old: 'preimage', new: 'replacement',
      before: '5156b682a59317dd2c464726fe7315933425671c9ed993ae3dc31ede5450e4b7', after: 'e3dbd182e1a122b8017a7029e57fbe7b117282d2b9c223489980d5f5adc79fe9' },
  ],
  'gridex_invoice_groups.protect_draft': [
    { migration: M('20261203100500_invoice_draft_required_payment_period'), old: 'p_old', new: 'p_new',
      before: '9a8be08b323354965e9ba92dcb232436d952b2cc9ba65d55a45cd7bfdf7d2101', after: '232db4add907dd49a689bceea0897361ab0ea82c4f2fc8f0133df365964de618' },
  ],
}

// 680511 tog med uppsägningstiden i fakturans avtalsunderlag. Återställ just den
// ändringen före de äldre stegen och jämför med schemaexporten vid 49632e123.
function beforeNoticeDays(body: string, root: string): string {
  const sql = readFileSync(`${root}/${M('20270120680511_contract_notice_days')}`, 'utf8')
  const parts = sql.split("('public.gridex_approve_invoice_export_item_v1(uuid,uuid,uuid,jsonb,text)',")
  if (parts.length !== 2) throw new Error('expected one invoice approval notice change')
  const end = parts[1].indexOf('$b$)')
  if (end < 0) throw new Error('incomplete invoice approval notice change')
  const change = parts[1].slice(0, end + '$b$'.length)
  const replacement = literal(change, 'b')
  if (body.split(replacement).length !== 2) throw new Error('invoice approval notice change must occur exactly once')
  const restored = body.replace(replacement, () => literal(change, 'a'))
  if (sha(restored) !== 'a441958ce8a83871e8e61fbb37d3e6abbb58084c29f01f6df286c101404ad4fc') {
    throw new Error('invoice approval before 680511 differs from schema 49632e123')
  }
  return restored
}

// Later forwards that only insert statements in these bodies: the production offset (r4456 1.10) and the stop for a locked
// invoice fee (25.28). Each inserted text is read from the unchanged migration file. The pins above decide whether the
// remaining body is exact, so an unknown later change still fails.
const LATER_INSERTIONS = ['20270120667001_locked_invoice_fee_stops_issue', '20270120658001_production_offset_settlement'].map(M)

function withoutLaterInsertions(body: string, root: string): string {
  for (const migration of LATER_INSERTIONS) {
    // Longest first: one inserted line is also the end of the same line with deeper indentation.
    const texts = [...readFileSync(`${root}/${migration}`, 'utf8').matchAll(/\$new\$([\s\S]*?)\$new\$/g)].map(match => match[1])
    for (const inserted of texts.sort((a, b) => b.length - a.length)) {
      if (inserted.endsWith('\n') && body.split(inserted).length === 2) body = body.replace(inserted, () => '')
    }
  }
  return body
}

function bodyRange(schema: string, name: string) {
  const head = 'CREATE FUNCTION ' + name + '('
  const at = schema.indexOf(head)
  if (at < 0 || schema.indexOf(head, at + 1) >= 0) throw new Error(`captured ${name} must occur exactly once`)
  const delimiter = /\bAS\s+(\$[A-Za-z0-9_]*\$)/i.exec(schema.slice(at))
  if (!delimiter) throw new Error(`captured ${name} body delimiter missing`)
  const start = at + delimiter.index + delimiter[0].length
  const end = schema.indexOf(delimiter[1] + ';', start)
  if (end < 0) throw new Error(`captured ${name} body end missing`)
  return { start, end }
}

/** Returns the reverse-rebuilt pre-branch body of one captured function. */
export function rebuildPreBranchBody(name: string, capturedBody: string, root = '.'): string {
  const steps = chains[name]
  if (!steps) throw new Error(`no predecessor chain for ${name}`)
  const previous = name === 'public.gridex_approve_invoice_export_item_v1' ? beforeNoticeDays(capturedBody, root) : capturedBody
  let body = withoutLaterInsertions(previous, root)
  for (const step of steps) {
    if (sha(body) !== step.after) throw new Error(`${name} is not the ${step.migration} post-image`)
    const sql = readFileSync(`${root}/${step.migration}`, 'utf8')
    const oldText = literal(sql, step.old)
    const newText = literal(sql, step.new)
    if (body.split(newText).length !== 2) throw new Error(`${name}: ${step.migration} patch must occur exactly once`)
    body = body.replace(newText, () => oldText)
    if (sha(body) !== step.before) throw new Error(`${name}: rebuilt body is not the ${step.migration} pre-image`)
  }
  return body
}

/** supabase/schema.sql with the six invoice bodies returned to their exact pre-branch predecessors. */
export function readInvoicePaymentPredecessorSchema(root = '.'): string {
  let schema = readFileSync(`${root}/supabase/schema.sql`, 'utf8')
  for (const name of Object.keys(chains)) {
    const { start, end } = bodyRange(schema, name)
    const body = rebuildPreBranchBody(name, schema.slice(start, end), root)
    schema = schema.slice(0, start) + body + schema.slice(end)
  }
  return schema
}
