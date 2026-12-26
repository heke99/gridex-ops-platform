'use client'

import { useActionState, useState } from 'react'
import { IDLE_CUSTOMER_ACTION_STATE as idle, type CustomerActionState } from '@/app/admin/customers/[id]/customer-action-state'
import { issueSelfBillingAction, recordSelfBillingAgreementAction, recordSelfBillingResponseAction } from '@/app/admin/customers/[id]/self-billing-actions'
import type { Configuration } from '@/lib/production/selfBilling'

type Scope = {companyId:string;customerId:string}
const box = 'grid gap-3 rounded-2xl bg-slate-50 p-4 text-sm [&_input]:block [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:p-2 [&_select]:block [&_select]:w-full [&_select]:rounded-lg [&_select]:border [&_select]:p-2'
function Fields({companyId,customerId}:Scope) {
  return <><input type="hidden" name="expected_company_id" value={companyId}/><input type="hidden" name="customer_id" value={customerId}/></>
}
function Submit({state,pending,title}:{state:CustomerActionState;pending:boolean;title:string}) {
  return <>{state.message && <p role={state.status === 'error'?'alert':'status'}>{state.message}</p>}
    <button className="rounded-xl bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-50" disabled={pending}>{pending?'Sparar…':title}</button></>
}
export function AgreementForm({configuration:{settings,series},privateCustomer=false,...scope}: Scope & {configuration:Configuration;privateCustomer?:boolean}) {
  const [state,action,pending] = useActionState(recordSelfBillingAgreementAction,idle)
  const [choice,setChoice] = useState('')
  return <form className={box} action={action}>
    <Fields {...scope}/>
    <label>Kundens val<select name="choice" value={choice} onChange={e=>setChoice(e.target.value)} required>
      <option value="" disabled>Välj</option>
      {settings && <option value="accepted">Godkänner självfakturering</option>}
      {!privateCustomer && <option value="own_invoice">Vill skicka egen faktura</option>}<option value="revoked">Återkallar medgivandet</option>
    </select></label>
    <label>Datum för kundens beslut<input name="agreedOn" type="date" required/></label>
    <label>Referens till skriftligt bevis<input name="evidenceReference" required/></label>
    {settings && choice==='accepted' && <>
      <input type="hidden" name="settingsId" value={settings.id}/>
      <p className="whitespace-pre-line">{settings.termsText}</p><p>{settings.approvalInstructions}</p>
      {settings.approvalMethod==='silent' && <p>{settings.objectionDays} dagar från den dag fakturan skickas. {settings.objectionInstructions}</p>}
      <label>Har kunden godkänt elektronisk faktura?<select name="electronicConsent" required defaultValue="">
        <option value="" disabled>Välj</option><option value="yes">Ja</option><option value="no">Nej</option>
      </select></label>
      <label>Kundens serieprefix<input name="prefix" required defaultValue={series?.prefix} readOnly={series?.used}/></label>
      <label>Första löpnummer<input name="firstNumber" inputMode="numeric" pattern="[1-9][0-9]*" required defaultValue={series?.firstNumber} readOnly={series?.used}/></label>
    </>}
    <Submit state={state} pending={pending} title="Registrera kundens val"/>
  </form>
}
export function ResponseForm({documentId,...scope}:Scope & {documentId:string}) {
  const [state,action,pending] = useActionState(recordSelfBillingResponseAction,idle)
  return <form className={box} action={action}>
    <Fields {...scope}/><input type="hidden" name="document_id" value={documentId}/>
    <label>Kundens besked<select name="response" required defaultValue="">
      <option value="" disabled>Välj</option><option value="accepted">Godkänner</option><option value="objected">Invänder</option>
    </select></label>
    <label>Mottaget den<input type="date" name="received_on" required/></label>
    <label>Referens till beskedet<input name="evidence_reference" required/></label>
    <Submit state={state} pending={pending} title="Registrera besked"/>
  </form>
}
export function IssueForm({statementId,electronic,correctionOf,...scope}:Scope & {statementId:string;electronic:boolean;correctionOf?:string}) {
  const [state,action,pending] = useActionState(issueSelfBillingAction,idle)
  return <form className={box} action={action}>
    <Fields {...scope}/><input type="hidden" name="statement_id" value={statementId}/>
    {correctionOf && <>
      <input type="hidden" name="manual_correction" value="yes"/>
      <p>Rättelsen gäller självfaktura {correctionOf}. Kunden har inget gällande medgivande för nya självfakturor.</p>
      <label>Skäl till rättelsen<textarea name="correction_reason" required rows={2}/></label>
    </>}
    <label>Fakturaform<select name="medium" required defaultValue="">
      <option value="" disabled>Välj</option><option value="paper">Papper</option>
      {electronic && <option value="electronic">Elektronisk</option>}
    </select></label>
    <p>Dokumentet får ett nummer i kundens serie. Ingen faktura skickas och inga pengar betalas ut.</p>
    <Submit state={state} pending={pending} title={correctionOf ? 'Rätta '+correctionOf : 'Skapa självfaktura eller rättelse'}/>
  </form>
}
