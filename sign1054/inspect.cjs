const fs=require('node:fs'), assert=require('node:assert/strict'), ts=require('typescript')
const app=JSON.parse(fs.readFileSync('manifest.json','utf8')).files
const source=p=>fs.readFileSync('work/'+p,'utf8')
for (const p of [...app.map(x=>x.path),'__tests__/contract-contact-order.test.ts']){
 const ast=ts.createSourceFile(p,source(p),ts.ScriptTarget.Latest,true)
 assert.deepStrictEqual(ast.parseDiagnostics,[],p)
}
function ordered(p,needles){
 const text=source(p)
 let pos=0
 for (const n of needles){
   const next=text.indexOf(n,pos)
   assert.ok(next>=pos,n)
   pos=next+n.length
 }
}
ordered('components/admin/customers/contracts/actions.ts',['export async function createContractFromOfferAction','requireAdminActionAccess','loadCustomerTenantContext(customerId, guard)','getContractOfferById(contractOfferId, companyId)','assertCustomerSiteTenant','assertMeteringPointTenant','readOfferStart(formData','resolveCommercialSelection(','gridex_create_internal_customer_contract_v1','if (offerStart)','saved.company_id !== companyId','saved.customer_id !== customerId','addCustomerContractEvent('])
ordered('lib/customer-contracts/onlineSigning.ts',['export async function sendOnlineContractSignatureRequest','await requireContractRecordsAvailable','await requireSignatureContact(input)','p_recipient_email: contact','await command(null)','const url = signingUrl','export async function finalizeOnlineContractSignature','loadOnlineSignatureReceipt(input.token)','pending?.switchStart?.basis !== input.switchStartBasis','confirmOrder(pending.order_terms, input.orderConfirmation)','await ensureDynamicPriceConsentForSigning','await requestedEarlyStart','gridex_finalize_customer_contract_signature_v4','gridex_finalize_customer_contract_signature_v3','gridex_finalize_customer_contract_signature_v2','earlyStart && accepted && result.request_id === pending.request_id','result.company_id === pending.company_id','result.customer_id === pending.customer_id','result.contract_id === pending.contract_id','recordEarlyStartRequest(earlyStart)'])
const page=source('app/sign/contract/[token]/page.tsx')
const check=page.match(/<input type="checkbox" name="early_start_request"[^>]+>/g)
assert.equal(check.length,1)
assert.ok(!/checked|required/i.test(check[0]))
assert.ok(check[0].includes('value={earlyStart.version}'))
console.log('14 parsed, unchanged order and optional version-bound checkbox')
