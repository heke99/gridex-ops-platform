     assert.equal(await f.verify(),true,'confirmed original '+name)
     const prev={...f.env}
     delete f.env.PUBLIC_SIGNING_BASE_URL
     f.env.NEXT_PUBLIC_APP_URL='https://alternate.example.invalid'
     assert.equal(await f.verify(),false)
     Object.assign(f.env,prev)
     const mutations=[
      "update customers set email='different@example.invalid' where id=@9",
      "update tenant_email_outbox set html_body=html_body||'changed'",
      "update tenant_email_outbox set text_body=text_body||'changed'",
      "update tenant_email_outbox set subject='changed'",
      "update tenant_email_outbox set customer_id=@903",
      "update communication_logs set company_id=@902",
      "update communication_logs set contract_id=@903",
      "update communication_logs set template_version='changed'",
      "update customer_contract_signature_requests set token_hash=repeat('a',64)",
      "update customer_contract_signature_requests set revoked_at=now()",
      "update company_email_templates set subject='changed'",
      "update company_email_templates set is_active=false"
     ]
     for(const change of mutations){
      await exec('savepoint change')
      await exec(change);assert.equal(await f.verify(),false,'stale projection must be denied')
      await exec('rollback to change;release change')
     }
     assert.equal(await f.verify(),true)
     assert.equal(f.observed.provider,0)
