it.each(['seed','linked','linked-current','verified-port','verified-port-known','verified-port-day90'])('bound point-only lookup %s',async mode=>{
  const site=io.db.tables.customer_sites[0], meter=io.db.tables.metering_points[0]
  const known=mode==='linked-current'||mode==='verified-port-known'||mode==='verified-port-day90'
  // DB trigger changes a blank supplier to explicitly unknown.
  Object.assign(site,{grid_owner_id:null,grid_owner_ediel_id:'99061',grid_area_code:'QXZ',current_supplier_unknown:!known,
    current_supplier_id:known?id(61):null,current_supplier_name:known?'Tidigare provleverantör 1067':null,
    status:'draft',address_hash:null,street:null,postal_code:null,city:null})
  Object.assign(meter,{grid_owner_id:mode==='seed'?null:id(60),grid_owner_ediel_id:'99061',grid_area_code:'QXZ'})
  const siteSnapshot={site_id:siteId,address_hash:'missing',grid_owner_id:null,facility_id:site.facility_id,
    grid_area_code:'QXZ',contract_id:contractId,operation_id:job.operation_id}
  Object.assign(target().payload as object,{site_snapshot:siteSnapshot})
  target().request_snapshot=siteSnapshot
  io.db.tables.supplier_switch_requests=[]
  io.db.tables.electricity_suppliers=mode==='seed'?[]:[
    {id:id(61),company_id:companyId,name:'Tidigare provleverantör 1067',is_active:true,is_own_supplier:false},
    {id:id(62),company_id:companyId,name:'Provbolag 1061',is_active:true,is_own_supplier:true},
  ]
  if(!mode.startsWith('verified-port'))io.owner.mockResolvedValue(null)
  const outbound=io.db.tables.outbound_requests.pop()!
  io.produce.mockImplementation(async()=>{
    io.db.tables.outbound_requests.push(outbound)
    committedOriginal()
    Object.assign(io.db.tables.ediel_message_intents[0].payload as object,{authorization_document_id:request().authorization_document_id})
    return io.db.tables.ediel_messages[0]
  })
  createOK=true
  if(mode==='verified-port-day90'){
    Object.assign(contract(),{starts_at:'2027-01-04',expected_start_at:'2027-01-04',requested_start_mode:'specific_date',requested_start_date:'2027-01-04'})
    Object.assign(target().payload as object,{requested_start_date:'2027-01-04'})
  }
  await runThree()
  const result=target().result as {readiness?:{issues:{code:string}[]},reason_code?:string}
  const issues=result?.readiness?.issues?.map(i=>i.code)??[]
  console.log(mode,target().status,target().last_error??'-',issues,result?.reason_code??'-',io.produce.mock.calls.length)
  expect(target().attempts).toBe(1)
  expect(issues).not.toContain('current_supplier_missing')
  const creates=io.rpc.mock.calls.filter(([name])=>name==='gridex_create_supplier_switch_v1')
  if(mode.startsWith('verified-port')){
    expect(creates).toHaveLength(1)
    expect(creates[0][1].p_request).toMatchObject({company_id:companyId,customer_id:customerId,contract_id:contractId,
      metering_point_id:pointId,grid_owner_id:id(60),incoming_supplier_name:'Provbolag 1061',
      current_supplier_name:known?'Tidigare provleverantör 1067':null,current_supplier_unknown:!known})
    expect(io.produce).toHaveBeenCalledOnce()
  } else {
    expect(creates).toHaveLength(0)
    expect(target().status).toBe('needs_review')
    if(mode==='seed')expect(issues).toContain('grid_owner_missing')
    else {
      expect(issues).not.toContain('grid_owner_missing')
      expect(io.owner.mock.calls[0][0]).toBe(id(60))
    }
    expect(io.claim).not.toHaveBeenCalled()
  }
})
