from pathlib import Path
src=Path('fixture.ts').read_text()
i=src.index("vi.mock('@/lib/operations/businessActions/supplierSwitchWorkerAuthority'")
j=src.index("vi.mock('@/lib/customers/customerOperationEvents'",i)
src=src[:i]+"""vi.mock('@/lib/ediel/services/authorization',()=>({assertEdielTenantActor:io.authorize}))
"""+src[j:]
src=src.replace("    if (name === 'gridex_z03_automation_contract_v1')", """    if (name === 'gridex_actor_has_company_permission') {
      return {data: args.p_actor_user_id===actorUserId && args.p_company_id===companyId && args.p_permission==='operations.write',error:null}
    }
    if (name === 'gridex_z03_automation_contract_v1')""")
i=src.index("    if (name === 'gridex_claim_signed_switch_job_v1')")
j=src.index("    if (name === 'gridex_terminalize_exhausted_customer_operation_jobs')",i)
src=src[:i]+"""    if (name === 'gridex_claim_signed_switch_job_v1') return claimPort(args)
"""+src[j:]
src=src.replace("verifyAuthorizationScopeCoverage: io.coverage", "verifyAuthorizationScopeCoverage: io.coverage, resolveAuthorizationDocumentIdForPowerOfAttorney: async (a:{companyId:string;powerOfAttorneyId:string})=>a.companyId===companyId&&a.powerOfAttorneyId===powerId?id(32):null")
src=src.replace("    if (name === 'gridex_actor_has_company_permission')",'''    if(name==='gridex_manual_supplier_start_floor_v1')return {data:null,error:null}
    if(name==='gridex_create_supplier_switch_v1'){
      if(!createOK)return {data:null,error:new Error('isolated_create_boundary')}
      const req={...(args.p_request as unknown as Record<string,unknown>),id:switchRequestId,prodat_variant:'L',
        lifecycle_block_id:null,paused_at:null,outbound_z03_message_id:null}
      io.db.tables.supplier_switch_requests.push(req)
      return {data:{request:req,existing:false},error:null}
    }
    if (name === 'gridex_actor_has_company_permission')''')
Path('work/__tests__/wake.test.ts').write_text(src+Path('wake.inc').read_text())
