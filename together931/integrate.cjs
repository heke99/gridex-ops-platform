'use strict'
// Apply to pinned inputs in memory only. Any unexpected context stops the test.
const assert=require('node:assert/strict')
const replace=(s,a,b)=>{assert(s.split(a).length===2,'integration anchor mismatch');return s.replace(a,()=>b)}
function sender(s){
 s="import { requireSignatureContact } from './signatureContact';\n"+s
 s=replace(s,"  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (\n    name: 'gridex_queue_customer_contract_signature_command_v1',",
   "  const contact = await requireSignatureContact(input);\n  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (\n    name: 'gridex_queue_customer_contract_signature_command_v1',")
 return replace(s,'p_recipient_email: input.recipientEmail.trim().toLowerCase(),','p_recipient_email: contact,')
}
function guard(s){
 const anchor=" then return 'outbound_frozen'; end if;\n -- Customer consent"
 return replace(s,anchor,` then return 'outbound_frozen'; end if;
 if p_channel='customer_email' and m->>'email_type'='contract.signature_requested'
    and gridex_first_mail.signature_contact_v1(p_company,(m->>'customer_id')::uuid,m->>'to_email') is not true
 then return 'mail_delivery_unverified'; end if;
 -- Customer consent`)
}
function preview(s){
 const anchor='   select c.email into v_address from public.customers c where c.id=p_customer and c.company_id=p_company for share nowait;'
 return replace(s,anchor,`   if v_purpose='contract.signature_requested' then
     if gridex_first_mail.signature_contact_v1(p_company,p_customer,m->>'to_email') is not true then return null; end if;
     select c.normalized_email into v_address from public.customers c where c.id=p_customer and c.company_id=p_company for share nowait;
   else
${anchor}
   end if;`)
}
module.exports={sender,guard,preview}
