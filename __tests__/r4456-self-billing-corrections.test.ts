// r4456: PF.17, NY.65, PB.08
import { expect, it, vi } from 'vitest'
import {
  agreement, db, fixed, id, issue, setupSelfBillingDocuments, statement, value, vat, type Doc,
} from './helpers/selfBillingDocuments'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
setupSelfBillingDocuments(['20270120400006_self_billing_corrections'])

const reason = 'Rättelse enligt kundens momsbesked'
async function change(choice: 'accepted' | 'revoked' | 'own_invoice', electronicConsent = true) {
  const change = { choice,agreedOn:'2026-06-01',evidenceReference:'Besked juni' }
  if (choice === 'accepted') {
    const settingsId = await value<string>('select public.ediel_save_self_billing_terms_v1($1,$2,$3,$4)->>\'id\'',
      [id(1),id(14),JSON.stringify({ termsText:'Juniavtal',approvalMethod:'explicit',approvalInstructions:'Svara enligt juniavtal' }),JSON.stringify({ noticeScope:'none' })])
    await db.query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by,self_billing_terms)
      values ($1,'receipt_terms','2026-06-01',$2,$3,'Juniavtal')`,[id(1),JSON.stringify(fixed),id(11)])
    Object.assign(change,{settingsId,electronicConsent,prefix:'P-001',firstNumber:1})
  }
  await value('select public.ediel_record_self_billing_agreement_v1($1,$2,$3,$4)',[id(1),id(11),id(21),JSON.stringify(change)])
}

async function taxableCorrection(choice: 'accepted' | 'revoked' | 'own_invoice', consent = true) {
  await agreement(1)
  await vat(1)
  await issue(await statement())
  await change(choice,consent)
  await vat(1,true)
  return statement()
}

const correct = (s: string,why: string | null = reason,electronic = false,actor = id(11)) =>
  value<{replayed:boolean,documents:Doc[]}>('select public.ediel_correct_production_self_billing_v1($1,$2,$3,$4,$5,$6)',
    [id(1),actor,id(21),s,electronic,why])

async function blocked(work: () => Promise<unknown>, error: RegExp) {
  await db.exec('savepoint blocked_issue')
  try { await expect(work()).rejects.toThrow(error) }
  finally { await db.exec('rollback to savepoint blocked_issue; release savepoint blocked_issue') }
}

it('uses January terms on first issue after the June agreement', async () => {
  await agreement(1)
  await vat(1)
  await change('accepted')
  expect((await issue(await statement())).documents).toMatchObject([{ kind:'invoice', approvalMethod:'silent', number:'P-001-1' }])
})

it('preserves the original terms on the credit and full replacement when VAT was omitted', async () => {
  const s = await taxableCorrection('accepted')
  expect((await issue(s)).documents).toMatchObject([
    { kind:'credit',originalNumber:'P-001-1',approvalMethod:'silent',amountOre:'-6000' },
    { kind:'invoice',approvalMethod:'silent',amountOre:'6000',vatOre:'1500' },
  ])
})

it('does not restore withdrawn electronic consent from the original invoice', async () => {
  const s = await taxableCorrection('accepted',false)
  await blocked(() => issue(s),/electronic_consent_required/)
  expect((await issue(s,1,false)).documents).toHaveLength(2)
})

it.each(['revoked','own_invoice'] as const)('records person, reason and time for a correction after %s', async choice => {
  const s = await taxableCorrection(choice)
  await blocked(() => issue(s,1,false),/manual_correction_required/)
  await blocked(() => correct(s,null),/reason_required/)
  await blocked(() => correct(s,'  '),/reason_required/)
  await blocked(() => correct(s,reason,true),/electronic_consent_required/)
  await blocked(() => correct(s,reason,false,id(12)),/forbidden/)
  const result = await correct(s)
  expect(result.documents).toMatchObject([
    { kind:'credit',originalNumber:'P-001-1',number:'P-001-2' },
    { kind:'invoice',number:'P-001-3',vatOre:'1500' },
  ])
  expect(JSON.stringify(result.documents)).not.toContain(reason)
  expect(await correct(s)).toEqual({ ...result,replayed:true })
  await blocked(() => correct(s,'Annat skäl'),/correction_reason_changed/)
  expect(await value(`select count(*)::int from gridex_production_settings.self_billing_documents d
    join gridex_production_settings.self_billing_documents o on o.id=d.corrected_document_id
    where d.statement_id=$1 and d.created_by=$2 and d.created_at>=o.created_at and d.correction_reason=$3
      and o.number='P-001-1' and d.agreement=o.agreement`,[s,id(11),reason])).toBe(2)
})

it('cannot create a first invoice by supplying a correction reason', async () => {
  await agreement(1)
  await vat(1)
  await change('revoked')
  const s = await statement()
  await blocked(() => issue(s,1,false),/agreement_required/)
  await blocked(() => correct(s),/original_required/)
  expect(await value('select count(*)::int from gridex_production_settings.self_billing_documents')).toBe(0)
})

it('keeps reference to the original through intermediate statements and adjustments', async () => {
  await agreement(1)
  await vat(1)
  await issue(await statement())
  const reprice = async (rate: string) => {
    await db.query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by,self_billing_terms)
      values ($1,'receipt_terms','2026-01-01',$2,$3,'Avtalad rutin')`,[id(1),JSON.stringify({...fixed,fixedOrePerKwh:rate}),id(11)])
    return statement()
  }
  await issue(await reprice('51'))
  await reprice('52')
  await change('revoked')
  const s = await reprice('53')
  expect((await correct(s,'Korrigerat pris')).documents).toMatchObject([
    { kind:'adjustment',originalNumber:'P-001-1',number:'P-001-3',amountOre:'240' },
  ])
})

it('rejects a disconnected original even when the period and customer match', async () => {
  const s = await taxableCorrection('revoked')
  await db.exec('set local session_replication_role=replica')
  await db.query('update gridex_production_settings.compensation_statements set supersedes_id=gen_random_uuid() where id=$1',[s])
  await db.exec('set local session_replication_role=origin')
  await blocked(() => correct(s),/original_required/)
})

it('only exposes the manual entry point to the service role', async () => {
  const fn = '(uuid,uuid,uuid,uuid,boolean,text)'
  for (const role of ['anon','authenticated','service_role']) {
    expect(await value('select has_function_privilege($1,$2,\'EXECUTE\')',[role,'gridex_production_settings.issue_with_original_v1'+fn])).toBe(false)
    expect(await value('select has_function_privilege($1,$2,\'EXECUTE\')',[role,'public.ediel_correct_production_self_billing_v1'+fn])).toBe(role==='service_role')
  }
})
