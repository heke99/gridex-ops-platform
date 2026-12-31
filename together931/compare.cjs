 const verify=async()=>{
   try {
    const rows=(await db.query(`select r.token_hash token, l.metadata->'template_snapshot' tpl, l.template_version rev,
        o.subject, o.html_body html, o.text_body as text
       from customer_contract_signature_requests r join communication_logs l
         on l.company_id=r.company_id and l.customer_id=r.customer_id and l.contract_id=r.customer_contract_id and
            l.id::text=r.metadata->>'signature_command_log_id' and l.metadata->>'signature_request_id'=r.id::text
       join tenant_email_outbox o on o.company_id=r.company_id and o.customer_id=r.customer_id and
            o.communication_log_id=l.id and o.id::text=r.metadata->>'signature_command_outbox_id'
       join company_email_templates t on t.id::text=l.metadata->'template_snapshot'->>'template_id'
            and t.company_id=l.company_id and t.is_active and t.language='sv' and t.template_key='contract.signature_requested'
            and t.subject=l.metadata->'template_snapshot'->>'subject'
            and t.body_html=l.metadata->'template_snapshot'->>'body_html'
            and t.body_text is not distinct from (l.metadata->'template_snapshot'->>'body_text')
       where r.company_id=$1 and r.customer_id=$2 and r.customer_contract_id=$3 and r.used_at is null and r.revoked_at is null
            and r.expires_at>clock_timestamp() and o.email_type='contract.signature_requested'
            and r.recipient_email=l.recipient_email and o.to_email=r.recipient_email
            and gridex_first_mail.signature_contact_v1(o.company_id,o.customer_id,o.to_email)
       for share of r,l,o,t`,[scope.companyId,scope.customerId,scope.contractId])).rows
    if(rows.length!==1)return false
    const {token,tpl,rev,subject,html,text}=rows[0]
    return model.originMatches(scope,model.serverPolicy(scope.companyId,tpl,rev),reviewed,{subject,html,text},token)
   }catch{return false}
 }
