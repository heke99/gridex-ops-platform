// masterplan: AT-Z13V-ESCO, AT-Z13VH-ESCO
// Finite consumer proof only. Query IO models configured profiles; this does
// not qualify a native source, ACK witness, whole contract or market activation.
import {beforeEach,describe,expect,it,vi} from 'vitest'
import {instantMicros} from '@/lib/time/instantMicros'
import {supabaseService} from '@/lib/supabase/service'
import {resolveSmtpRouteProfile,resolveTransportSmtpFrom} from '@/lib/ediel/transport/index.part-2'
import {evaluateEdielRouteContract} from '@/lib/ediel/outbox/routeContract'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {getEdielRouteRuntimeByCommunicationRouteId} from '@/lib/ediel/config'
import {resolveCanonicalOutboundContext} from '@/lib/ediel/core/kernelLegacy'

const io=vi.hoisted(()=>({certificates:[] as Record<string,unknown>[],mailboxes:[] as Record<string,unknown>[],mailboxError:false,profiles:[] as Record<string,unknown>[],views:[] as Record<string,unknown>[],
 beforeView:null as (()=>void)|null,reads:[] as string[],actor:vi.fn(),route:vi.fn(),override:null as Record<string,unknown>|null}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from:(table:string)=>{
 io.reads.push(table)
 const filters:((row:Record<string,unknown>)=>boolean)[]=[]
 const query={select:()=>query,eq:(key:string,value:unknown)=>{filters.push(row=>row[key]===value);return query},
  is:(key:string,value:null)=>{filters.push(row=>row[key]===value);return query},
  limit:()=>query,
  ilike:(key:string,pattern:string)=>{
   let literal=''
   for(let i=0;i<pattern.length;i++){
    const char=pattern[i]
    if(char==='%'||char==='_')throw new Error('unescaped address')
    if(char!=='\\'){literal+=char;continue}
    const escaped=pattern[++i]
    if(escaped!=='\\'&&escaped!=='%'&&escaped!=='_')throw new Error('unescaped address')
    literal+=escaped
   }
   filters.push(row=>String(row[key]).toLowerCase()===literal.toLowerCase());return query
  },
  or:(expression:string)=>{
   if(table==='ediel_mailboxes'){
    const [company]=expression.split(',')
    const sharedOnly=expression.includes('and(company_id.is.null,is_shared_platform_mailbox.eq.true)')
    return Promise.resolve({error:io.mailboxError?new Error('mailbox lookup unavailable'):null,
     data:io.mailboxes.filter(row=>((row.company_id===null&&(!sharedOnly||row.is_shared_platform_mailbox===true))||row.company_id===company.split('.eq.')[1])&&filters.every(f=>f(row)))})
   }
   const [absent,...conditions]=expression.split(',');const key=absent.split('.')[0]
   if(key==='valid_from'||key==='valid_to'){
    const op=key==='valid_from'?'lte':'gt'
    const prefix=key+'.'+op+'.'
    if(absent!==key+'.is.null'||conditions.length!==1||!conditions[0].startsWith(prefix))throw new Error('invalid validity filter')
    const at=instantMicros(conditions[0].slice(prefix.length))!
    filters.push(row=>row[key]===null||(op==='lte'?instantMicros(String(row[key]))!<=at:instantMicros(String(row[key]))!>at));return query
   }
   const values=conditions.map(condition=>condition.split('.eq.')[1])
   filters.push(row=>row[key]===null||values.includes(String(row[key])));return query},
  maybeSingle:async()=>{const rows=(table==='ediel_certificates'?io.certificates:table==='ediel_route_profiles'?io.profiles:io.views).filter(row=>filters.every(f=>f(row)))
   if(table==='ediel_route_runtime_v')io.beforeView?.()
   if(rows.length>1)return {data:null,error:{code:'PGRST116',message:'Multiple rows cannot be returned as one JSON object'}}
   return {data:table==='ediel_route_runtime_v'&&rows[0]&&io.override?{...rows[0],...io.override}:rows[0]??null,error:null}},
  then:(resolve:(value:unknown)=>unknown,reject:(reason:unknown)=>unknown)=>Promise.resolve({data:(table==='ediel_route_profiles'?io.profiles:io.views).filter(row=>filters.every(f=>f(row))),error:null}).then(resolve,reject)}
 return query
}}}))
vi.mock('@/lib/ediel/core/actorRegistry',()=>({resolveCanonicalActorContext:io.actor}))
vi.mock('@/lib/cis/db-routes',()=>({findBestCommunicationRoute:io.route}))

const company='00000000-0000-4000-8000-000000000001',route='00000000-0000-4000-8000-000000000002'
const app='23-DGI-PRODAT'
const selection=()=>({companyId:company,ackProfile:{family:'APERAK' as const,code:'APERAK',environment:'test' as const,applicationReference:app}})
function profile(id:string,family:string|null='APERAK',applicationReference=app,code:string|null='APERAK'){
 return {id,company_id:company,communication_route_id:route,environment:'test',message_family:family,
  business_code:code,application_reference:applicationReference,is_active:true,is_enabled:true,
  direction:null,valid_from:null,valid_to:null,
  sender_ediel_id:'OWN',receiver_ediel_id:'COUNTERPART',message_standard:'edifact',payload_format:'edifact',
  mailbox:'synthetic@example.invalid'}
}
function view(row:Record<string,unknown>){return {...row,route_profile_id:row.id,message_standard:'edifact',payload_format:'edifact',
 communication_route_active:true,route_name:'Synthetic ACK route',route_scope:'ediel_ack',route_type:'smtp',
 target_system:'counterparty',target_email:'synthetic@example.invalid',receiver_ediel_id:'COUNTERPART',sender_ediel_id:'OWN',
 ack_mode:'default',default_message_version:null}}
function configure(rows:Record<string,unknown>[]){io.profiles=rows;io.views=rows.map(view)}
beforeEach(()=>{vi.clearAllMocks();io.reads=[];io.beforeView=null;io.certificates=[];io.override=null;io.mailboxes=[];io.mailboxError=false
 configure([profile('old-e66',null,'23-DGI-E66-T',null),profile('contrl','CONTRL',app,'CONTRL'),profile('aperak')])
 io.actor.mockResolvedValue({senderEdielId:'OWN',senderName:'Synthetic',senderSubAddress:null,mailbox:'synthetic@example.invalid',defaultApplicationReference:app})
 io.route.mockResolvedValue({id:route,company_id:company,is_active:true,route_name:'Synthetic',route_scope:'ediel_ack',environment_type:'bilateral_test',target_email:'synthetic@example.invalid'})
})

describe('fresh ACK profiles use the source-qualified unique configuration',()=>{
 it('keeps the original unqualified three-profile ambiguity visible',async()=>{
  await expect(getEdielRouteRuntimeByCommunicationRouteId(route,{companyId:company})).rejects.toMatchObject({code:'ediel_route_profile_ambiguous'})
 })
 it('selects only actual source-APP APERAK among retained E66 and CONTRL',async()=>{
  await expect(getEdielRouteRuntimeByCommunicationRouteId(route,selection())).resolves.toMatchObject({route_profile_id:'aperak',application_reference:app,message_family:'APERAK'})
  expect(io.reads).toContain('ediel_route_profiles')
 })
 it('passes the exact ACK context through the public outbound wrapper and registry',async()=>{
  const params={requestType:'ediel_ack' as const,companyId:company,environment:'test' as const,applicationReference:app,
   ackProfile:{family:'APERAK' as const,code:'APERAK'}}
  await expect(resolveCanonicalOutboundContext(params)).resolves.toMatchObject({routeRuntime:{route_profile_id:'aperak'},applicationReference:app})
 })
 it('does not reinterpret explicit NULL or business-route ACK context as a legacy call',async()=>{
  for(const params of [{requestType:'ediel_ack',ackProfile:null},
   {requestType:'metering_access',ackProfile:{family:'APERAK',code:'APERAK'}}]){
   await expect(resolveCanonicalOutboundContext({...params,companyId:company,environment:'test',applicationReference:app} as never))
    .rejects.toThrow('ediel_ack_route_profile_basis_required')
  }
  expect(io.reads).toEqual([])
 })
 for(const [label,delta] of Object.entries({tenant:{company_id:'foreign'},route:{communication_route_id:'foreign'},
  environment:{environment:'production'},APP:{application_reference:'23-DGI-E66-T'},family:{message_family:'CONTRL'},
  code:{business_code:'CONTRL'},inactive:{is_active:false},disabled:{is_enabled:false}})){
  it('refuses only '+label+'-incompatible candidates without fallback',async()=>{
   configure([{...profile('wrong'),...delta}])
   await expect(getEdielRouteRuntimeByCommunicationRouteId(route,selection())).rejects.toThrow('ediel_ack_route_profile_required')
   expect(io.reads).not.toContain('ediel_route_runtime_v')
  })
 }
 it('refuses absence without an unfiltered view fallback',async()=>{
  configure([]);await expect(getEdielRouteRuntimeByCommunicationRouteId(route,selection())).rejects.toThrow('ediel_ack_route_profile_required')
  expect(io.reads).not.toContain('ediel_route_runtime_v')
 })
 it.each([['specific',profile('second')],['wildcard',profile('generic',null,app,null)]])('refuses a competing %s profile',async(_label,second)=>{
  configure([profile('first'),second]);await expect(getEdielRouteRuntimeByCommunicationRouteId(route,selection())).rejects.toMatchObject({code:'PGRST116'})
  expect(io.reads).not.toContain('ediel_route_runtime_v')
 })
 it('preserves a unique enabled legacy NULL-active profile',async()=>{
  configure([{...profile('legacy',null,app,null),is_active:null}])
  await expect(getEdielRouteRuntimeByCommunicationRouteId(route,selection())).resolves.toMatchObject({route_profile_id:'legacy'})
 })
 it('keeps a legacy NULL-active competitor in the ambiguity universe',async()=>{
  configure([profile('explicit'),{...profile('legacy',null,app,null),is_active:null}])
  await expect(getEdielRouteRuntimeByCommunicationRouteId(route,selection())).rejects.toMatchObject({code:'PGRST116'})
  expect(io.reads).not.toContain('ediel_route_runtime_v')
 })
 it('accepts a unique compatible NULL family/code without discarding its identity',async()=>{
  configure([profile('generic',null,app,null)])
  await expect(getEdielRouteRuntimeByCommunicationRouteId(route,selection())).resolves.toMatchObject({route_profile_id:'generic'})
 })
 for(const [label,delta] of Object.entries({profile:{route_profile_id:'other'},tenant:{company_id:'other'},route:{communication_route_id:'other'},
  environment:{environment:'production'},APP:{application_reference:'23-DGI-E66-T'},family:{message_family:'CONTRL'},code:{business_code:'CONTRL'},disabled:{is_enabled:false}})){
  it('refuses a returned runtime '+label+' mismatch',async()=>{
   configure([profile('aperak')]);io.override=delta
   await expect(getEdielRouteRuntimeByCommunicationRouteId(route,selection())).rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
  })
 }
 it('refuses a missing exact-profile runtime view',async()=>{
  configure([profile('aperak')]);io.views=[]
  await expect(getEdielRouteRuntimeByCommunicationRouteId(route,selection())).rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
 })
 it('retains the ordinary single-profile result after a scoped active-profile read',async()=>{
  configure([profile('ordinary',null,'23-DGI-E66-T',null)])
  await expect(getEdielRouteRuntimeByCommunicationRouteId(route,{companyId:company})).resolves.toMatchObject({route_profile_id:'ordinary'})
  expect(io.reads).toEqual(['ediel_route_runtime_v','ediel_route_profiles'])
 })
 it('refuses incomplete or unsafe ACK query context before any profile read',async()=>{
  for(const context of [{...selection(),companyId:null},
   {...selection(),ackProfile:null},
   {...selection(),ackProfile:{...selection().ackProfile,applicationReference:''}},
   {...selection(),ackProfile:{...selection().ackProfile,code:'APERAK),is_active.eq.false'}},
   {...selection(),ackProfile:{...selection().ackProfile,family:'UNKNOWN'}},
   {...selection(),ackProfile:{...selection().ackProfile,environment:'other'}}]){
   await expect(getEdielRouteRuntimeByCommunicationRouteId(route,context as never)).rejects.toThrow('ediel_ack_route_profile_basis_required')
  }
  expect(io.reads).toEqual([])
 })
})

// T 24.A-7 §§5.2.4, 5.4.4 and 5.5. Resolve the same technical return path at
// draft, queue and SMTP preparation, without creating an external message.
function queued(family='APERAK',applicationReference=app,code=family) {
  return {company_id:company,communication_route_id:route,route_profile_id:'selected',direction:'outbound',
    message_standard:'edifact',message_family:family,message_code:code,environment:'test',
    sender_ediel_id:'OWN',receiver_ediel_id:'COUNTERPART',application_reference:applicationReference,
    receiver_email:'synthetic@example.invalid',mailbox:'synthetic@example.invalid'} as EdielMessageRow
}

describe('queued ACK keeps the unique active return profile',()=>{
  it.each([
    {direction:'inbound'}, {direction:'unknown'}, {valid_to:'2020-01-01T00:00:00Z'}, {valid_from:'2100-01-01T00:00:00Z'},
  ])('excludes an unusable reply profile %o before resolving ambiguity',async delta=>{
    const invalid={...profile('selected'),...delta}
    configure([invalid])
    await expect(resolveSmtpRouteProfile(queued())).rejects.toThrow('ediel_ack_route_profile_required')
    expect(io.reads).not.toContain('ediel_route_runtime_v')
    const current={...profile('selected'),direction:'outbound'}
    configure([{...invalid,id:'old'},current])
    await expect(resolveSmtpRouteProfile(queued())).resolves.toEqual(current)
  })
  it('preserves microseconds and rejects expiry while the runtime view is loading',async()=>{
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2027-01-01T00:00:00Z'))
      const current={...profile('selected'),valid_to:'2027-01-01T00:00:00.000001Z'}
      configure([current,{...profile('future'),valid_from:current.valid_to}])
      await expect(resolveSmtpRouteProfile(queued())).resolves.toEqual(current)
      io.beforeView=()=>vi.setSystemTime(new Date('2027-01-01T00:00:00.001Z'))
      await expect(resolveSmtpRouteProfile(queued())).rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
    } finally {vi.useRealTimers()}
  })
  it('rechecks the same profile at the inclusive start and exclusive expiry before sending',async()=>{
    vi.useFakeTimers()
    try {
      const current={...profile('selected'),direction:'outbound',valid_from:'2027-01-01T00:00:00Z',valid_to:'2027-01-01T00:00:01Z'}
      configure([current])
      vi.setSystemTime(new Date(current.valid_from))
      await expect(evaluateEdielRouteContract(queued())).resolves.toMatchObject({ok:true})
      vi.setSystemTime(new Date(current.valid_to))
      await expect(resolveSmtpRouteProfile(queued())).rejects.toThrow('ediel_ack_route_profile_required')
    } finally {vi.useRealTimers()}
  })

  it.each([
    ['APERAK',app,'APERAK'],['CONTRL','23-DDQ-PRODAT','CONTRL'],['UTILTS_ERR','23-DGI-E66-T','UTILTS_ERR'],
    ['UTILTS','23-DDQ-E66-S','ERR'],
  ])('resolves %s on a route with multiple processes and roles',async(family,ref,code)=>{
    const selected=profile('selected',family,ref,code)
    configure([profile('other',null,'23-DDK-E31-T',null),{...selected,id:'inactive',is_active:false},
      {...selected,id:'foreign',company_id:'foreign'}, {...selected,id:'disabled',is_enabled:false},
      {...selected,id:'production',environment:'production'},selected])
    const message=queued(family,ref,code)
    await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:true,receiverEdielId:'COUNTERPART'})
    await expect(resolveSmtpRouteProfile(message)).resolves.toEqual(selected)
  })
  it('preserves both technical subaddresses for a single legacy active profile',async()=>{
    const active={...profile('selected'),is_active:null,sender_sub_address:'X',sender_subaddress:'X',
      receiver_message_subaddress:'Y',receiver_subaddress:'Y',subaddress_required:true}
    configure([active])
    const message={...queued(),sender_sub_address:'X',receiver_sub_address:'Y'}
    await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:true,receiverSubaddress:'Y'})
    await expect(resolveSmtpRouteProfile(message)).resolves.toEqual(active)
  })
  it('holds a canonical ACK missing its original profile ID before any generic lookup',async()=>{
    configure([profile('selected')])
    const message={...queued(),source_operation_id:'ediel_ack:original:APERAK:message',route_profile_id:null}
    await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:false,blocker:'ediel_ack_route_profile_basis_required'})
    await expect(resolveSmtpRouteProfile(message)).rejects.toThrow('ediel_ack_route_profile_basis_required')
    expect(io.reads).toEqual([])
  })
  it('holds an SMTP override that conflicts with the runtime view',async()=>{
    configure([{...profile('selected'),smtp_to:'other@example.invalid'}])
    await expect(evaluateEdielRouteContract(queued())).resolves.toMatchObject({ok:false,blocker:'ediel_ack_route_profile_scope_mismatch'})
    await expect(resolveSmtpRouteProfile(queued())).rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
  })
  it('does not silently retarget a queued ACK to a replacement with identical addresses',async()=>{
    configure([profile('selected')])
    await expect(evaluateEdielRouteContract(queued())).resolves.toMatchObject({ok:true})
    configure([profile('replacement')])
    await expect(resolveSmtpRouteProfile(queued())).rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
    await expect(evaluateEdielRouteContract(queued())).resolves.toMatchObject({ok:false,blocker:'ediel_ack_route_profile_scope_mismatch'})
  })
  it('still counts active compatible wildcard profiles as competitors',async()=>{
    configure([profile('selected'),{...profile('compatible',null,app,null),is_active:null}])
    await expect(resolveSmtpRouteProfile(queued())).rejects.toMatchObject({code:'PGRST116'})
    await expect(evaluateEdielRouteContract(queued())).resolves.toMatchObject({ok:false,blocker:'ediel_route_profile_ambiguous'})
  })

  it('resolves a single active profile despite inactive history and keeps its certificate',async()=>{
    const active={...profile('selected'),receiver_certificate_id:'own-cert'}
    configure([active,{...active,id:'old',is_active:false,receiver_certificate_id:'old-cert'}])
    await expect(evaluateEdielRouteContract(queued())).resolves.toMatchObject({ok:true,certificateId:'own-cert'})
    await expect(resolveSmtpRouteProfile(queued())).resolves.toEqual(active)
  })

  for(const [label,delta] of Object.entries({
    tenant:{company_id:'foreign'},environment:{environment:'production'},route:{communication_route_id:'other'},
    sender:{sender_ediel_id:'LEGAL'},receiver:{receiver_ediel_id:'OTHER'},mailbox:{mailbox:'other@example.invalid'},
    senderSub:{sender_subaddress:'other'},receiverSub:{receiver_subaddress:'other'},recipient:{target_email:'other@example.invalid'},
    requiredSub:{subaddress_required:true},APP:{application_reference:'23-DDQ-PRODAT'},inactive:{communication_route_active:false},
    certificate:{receiver_certificate_id:'replaced'},tls:{tls_required:true},
  })) {
    it('holds a '+label+' change between profile and runtime reads',async()=>{
      configure([profile('selected')])
      io.override=delta
      await expect(evaluateEdielRouteContract(queued())).resolves.toMatchObject({ok:false,blocker:'ediel_ack_route_profile_scope_mismatch'})
      await expect(resolveSmtpRouteProfile(queued())).rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
    })
  }
  it('requires a valid match for the original role even with a profile ID',async()=>{
    configure([profile('selected','APERAK','23-DDQ-PRODAT')])
    await expect(evaluateEdielRouteContract(queued())).resolves.toMatchObject({ok:false,blocker:'ediel_ack_route_profile_required'})
    await expect(resolveSmtpRouteProfile(queued())).rejects.toThrow('ediel_ack_route_profile_required')
  })
  it('rejects disagreeing technical subaddress aliases even when the effective alias is correct',async()=>{
    configure([{...profile('selected'),receiver_message_subaddress:'A',receiver_subaddress:'B'}])
    const message={...queued(),receiver_sub_address:'A'}
    await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:false})
    await expect(resolveSmtpRouteProfile(message)).rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
  })
})

// T 24.A-7 §5.4.4. Logical mailbox labels are not SMTP addresses. A fresh
// response must bind the actual envelope and header sender to the delivery.
describe('bound ACK SMTP From is the original receiving address',()=>{
  const address='synthetic@example.invalid',other='different@example.invalid'
  const smtp={from:address,user:address}
  const registered={company_id:company,environment:'test',is_active:true,email_address:address}
  beforeEach(()=>{io.mailboxes=[registered];configure([profile('selected')])})
  it('keeps the saved delivery address with a logical mailbox and a shared account',async()=>{
    configure([{...profile('selected'),mailbox:'logical-A'}])
    io.mailboxes=[{...registered,company_id:null,is_shared_platform_mailbox:true},{...registered,email_address:other}]
    const message={...queued(),sender_email:' Synthetic@EXAMPLE.invalid ',mailbox:'logical-A'}
    await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:true})
    await expect(resolveTransportSmtpFrom(message,{from:other,user:' SYNTHETIC@example.invalid '}))
      .resolves.toEqual({from:address,source:'message_mailbox'})
  })
  for(const [label,rows] of Object.entries({
    unshared:[{...registered,company_id:null,is_shared_platform_mailbox:false}],
    unspecified:[{...registered,company_id:null}],
    foreignShared:[{...registered,company_id:'other',is_shared_platform_mailbox:true}],
    duplicateCompany:[registered,{...registered,email_address:address.toUpperCase()}],
    duplicateShared:[registered,{...registered,company_id:null,is_shared_platform_mailbox:true}],
    duplicatePlatform:[1,2].map(id=>({...registered,id,company_id:null,is_shared_platform_mailbox:true})),
    padded:[{...registered,email_address:' '+address+' '}],
  })) {
    it('holds '+label+' registration under the DSN mailbox predicate',async()=>{
      io.mailboxes=rows
      await expect(resolveTransportSmtpFrom(queued(),smtp)).rejects.toThrow('ediel_original_mailbox_smtp_custody_required')
    })
  }
  it('counts only eligible registrations and matches literal case-insensitive email addresses',async()=>{
    const email='ediel_ops@example.invalid'
    io.mailboxes=[{...registered,email_address:email.toUpperCase()},
      {...registered,email_address:'ediel-ops@example.invalid'},{...registered,is_active:false,email_address:email},
      {...registered,company_id:null,is_shared_platform_mailbox:false,email_address:email}]
    await expect(resolveTransportSmtpFrom({...queued(),sender_email:email,mailbox:'logical-A'},{from:address,user:email}))
      .resolves.toEqual({from:email,source:'message_mailbox'})
  })
  it('keeps the configured ordinary fallback separate from unowned registrations',async()=>{
    io.mailboxes=[{...registered,company_id:null}]
    await expect(resolveTransportSmtpFrom({...queued('PRODAT',app,'Z03'),sender_email:address},{from:other,user:address}))
      .resolves.toEqual({from:other,source:'configured_default'})
  })
  it('preserves ordinary sender selection with an explicitly shared registration',async()=>{
    io.mailboxes=[{...registered,company_id:null,is_shared_platform_mailbox:true}]
    await expect(resolveTransportSmtpFrom({...queued('PRODAT',app,'Z03'),sender_email:address},smtp))
      .resolves.toEqual({from:address,source:'message_mailbox'})
  })
  it('selects a valid saved mailbox address when sender_email is absent despite multiple mailboxes',async()=>{
    io.mailboxes=[registered,{...registered,email_address:other}]
    await expect(resolveTransportSmtpFrom({...queued(),sender_email:null},smtp))
      .resolves.toEqual({from:address,source:'message_mailbox'})
  })
  for(const [label,fields] of Object.entries({
    conflict:{sender_email:other,mailbox:address},
    invalid:{sender_email:'not-an-email',mailbox:address},
    missing:{sender_email:null,mailbox:'logical-A'},
  })) {
    it('holds '+label+' sender evidence before selecting a fallback',async()=>{
      configure([{...profile('selected'),mailbox:fields.mailbox}])
      const message={...queued(),...fields}
      await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:false,blocker:'ediel_original_mailbox_smtp_custody_required'})
      await expect(resolveTransportSmtpFrom(message,smtp)).rejects.toThrow('ediel_original_mailbox_smtp_custody_required')
    })
  }
  it('holds a profile with conflicting SMTP sender despite a logical mailbox',async()=>{
    configure([{...profile('selected'),mailbox:'logical-A',smtp_from:other}])
    const message={...queued(),mailbox:'logical-A',sender_email:address}
    await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:false,blocker:'ediel_original_mailbox_smtp_custody_required'})
    await expect(resolveSmtpRouteProfile(message)).rejects.toThrow('ediel_original_mailbox_smtp_custody_required')
  })
  for(const [label,override] of Object.entries({foreign:{company_id:'other'},inactive:{is_active:false},
    environment:{environment:'production'},replacement:{email_address:other}})){
    it('holds a '+label+' mailbox even if configured fallback matches the saved From',async()=>{
      io.mailboxes=[{...registered,...override}]
      await expect(resolveTransportSmtpFrom({...queued(),sender_email:address},smtp))
        .rejects.toThrow('ediel_original_mailbox_smtp_custody_required')
    })
  }
  it.each([other,'logical-login',null])('holds a mismatched or unproven authenticated user %s',async user=>{
    await expect(resolveTransportSmtpFrom({...queued(),sender_email:address},{from:address,user}))
      .rejects.toThrow('ediel_original_mailbox_smtp_custody_required')
  })
  it('holds a failed proof of mailbox registration while preserving ordinary SMTP fallback',async()=>{
    const registered=io.mailboxes
    io.mailboxes=[]
    await expect(resolveTransportSmtpFrom(queued(),smtp)).rejects.toThrow('ediel_original_mailbox_smtp_custody_required')
    // En läsning som inte svarade säger inget om brevlådan: raden sänds inte, men får försökas igen.
    io.mailboxes=registered
    io.mailboxError=true
    await expect(resolveTransportSmtpFrom(queued(),smtp)).rejects.toThrow('mailbox lookup unavailable')
    await expect(resolveTransportSmtpFrom(queued('PRODAT',app,'Z03'),smtp))
      .resolves.toEqual({from:address,source:'configured_default'})
  })
})

describe('technical reply profile lookup after persistence',()=>{
  const source='10000000-0000-4000-8000-000000000001'
  const technical=()=>({...queued('CONTRL',''),related_message_id:source,source_operation_id:`ediel_ack:${source}:CONTRL:message`})
  it.each([
    {sender_ediel_id:'OTHER'}, {receiver_ediel_id:'OTHER'},
    {sender_ediel_id:null}, {receiver_ediel_id:null},
  ])('does not count a wildcard for another UNB pair as a technical competitor: %o',async change=>{
    const selected=profile('selected','CONTRL','','CONTRL')
    configure([selected,{...profile('unrelated',null,'',null),...change}])
    await expect(resolveSmtpRouteProfile(technical())).resolves.toEqual(selected)
    await expect(evaluateEdielRouteContract(technical())).resolves.toMatchObject({ok:true,receiverEdielId:'COUNTERPART'})
  })
  it('uses the stored transport pair on a production-shaped source-bound CONTRL with APP',async()=>{
    const selected={...profile('selected',null,app,null),environment:'production',
      tls_required:true,encryption_mode:'none',transport_security_mode:'unencrypted'}
    configure([{...selected,id:'unrelated',receiver_ediel_id:'OTHER'},selected])
    const message={...technical(),application_reference:app,environment:'production' as const,test_flag:0 as const}
    await expect(resolveSmtpRouteProfile(message)).resolves.toEqual(selected)
    await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:true,receiverEdielId:'COUNTERPART'})
  })
  it('keeps a second compatible transport pair ambiguous despite a saved profile ID',async()=>{
    configure([profile('selected','CONTRL','','CONTRL'),profile('other',null,'',null)])
    await expect(resolveSmtpRouteProfile(technical())).rejects.toMatchObject({code:'PGRST116'})
    await expect(evaluateEdielRouteContract(technical())).resolves.toMatchObject({ok:false,blocker:'ediel_route_profile_ambiguous'})
  })
  it('never sends on the wrong pair or substitutes a replacement after narrowing the set',async()=>{
    const wrong={...profile('selected','CONTRL','','CONTRL'),receiver_ediel_id:'OTHER'}
    configure([wrong])
    await expect(resolveSmtpRouteProfile(technical())).rejects.toThrow('ediel_ack_route_profile_required')
    expect(io.reads).not.toContain('ediel_route_runtime_v')
    configure([wrong,profile('replacement',null,'',null)])
    await expect(resolveSmtpRouteProfile(technical())).rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
    await expect(evaluateEdielRouteContract(technical())).resolves.toMatchObject({ok:false,blocker:'ediel_ack_route_profile_scope_mismatch'})
  })
  it.each([{receiver_ediel_id:'OTHER'},{target_email:'other@example.invalid'},{receiver_subaddress:'OTHER'}])(
    'keeps the independent runtime checks after transport selection: %o',async change=>{
      configure([profile('selected','CONTRL','','CONTRL'),{...profile('unrelated',null,'',null),sender_ediel_id:'OTHER'}])
      io.override=change
      await expect(resolveSmtpRouteProfile(technical())).rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
      await expect(evaluateEdielRouteContract(technical())).resolves.toMatchObject({ok:false,blocker:'ediel_ack_route_profile_scope_mismatch'})
    })
  it('does not narrow legacy, mismatched source, non-message or application reply selectors',async()=>{
    for(const message of [queued('CONTRL'),{...technical(),application_reference:app,related_message_id:'other'},
      {...technical(),application_reference:app,source_operation_id:`ediel_ack:${source}:CONTRL:other`},
      {...queued(),related_message_id:source,source_operation_id:`ediel_ack:${source}:APERAK:message`}]){
      configure([profile('selected',null,app,null),{...profile('other',null,app,null),receiver_ediel_id:'OTHER'}])
      await expect(resolveSmtpRouteProfile(message)).rejects.toMatchObject({code:'PGRST116'})
    }
  })
  it('keeps an explicit empty original UNB 0026 only for exact source-bound CONTRL',async()=>{
    configure([profile('selected','CONTRL','', 'CONTRL'),profile('other','CONTRL',app,'CONTRL')])
    await expect(evaluateEdielRouteContract(technical())).resolves.toMatchObject({ok:true})
    await expect(resolveSmtpRouteProfile(technical())).resolves.toMatchObject({id:'selected'})
  })
  it('never applies a default APP for a technical reply with an empty original APP',async()=>{
    configure([profile('selected','CONTRL',app,'CONTRL')])
    await expect(resolveSmtpRouteProfile(technical())).rejects.toThrow('ediel_ack_route_profile_required')
    await expect(evaluateEdielRouteContract(technical())).resolves.toMatchObject({ok:false,blocker:'ediel_ack_route_profile_required'})
  })
  it('refuses missing, whitespace, unrelated or non-technical empty references',async()=>{
    for(const message of [{...technical(),application_reference:null},{...technical(),application_reference:' '},
      {...technical(),related_message_id:'foreign'},queued('CONTRL',''),queued('APERAK',''),queued('UTILTS_ERR','','ERR')]){
      await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:false,blocker:'ediel_ack_route_profile_basis_required'})
      await expect(resolveSmtpRouteProfile(message)).rejects.toThrow('ediel_ack_route_profile_basis_required')
    }
    expect(io.reads).toEqual([])
  })
  // r4456: F-037
  it('sends a source-bound CONTRL without reference only on its saved profile and unchanged transport',async()=>{
    const bound={...technical(),application_reference:null,raw_payload:"UNA:+.? 'UNB+UNOC:3+OWN:ZZ+COUNTERPART:ZZ+261222:0800+SVAR1'UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+FIL1+COUNTERPART:ZZ+OWN:ZZ+1'UNT+3+1'UNZ+1+SVAR1'"}
    const saved=profile('selected',null,app,null)
    configure([saved,{...profile('other',null,'23-DDQ-PRODAT',null)},{...profile('utilts',null,'23-DDQ-E66-S',null),encryption_mode:'smime'}])
    await expect(resolveSmtpRouteProfile(bound)).resolves.toMatchObject({id:'selected'})
    configure([saved,{...profile('other',null,'23-DDQ-PRODAT',null),encryption_mode:'smime'}])
    await expect(resolveSmtpRouteProfile(bound)).rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
    for(const difference of [{smtp_to:'other@example.invalid'},{smtp_from:'other@example.invalid'},{receiver_certificate_id:'other'},{certificate_id:'other'},{smtp_host:'other.example.invalid'}]){
      configure([saved,{...profile('other',null,'23-DDQ-PRODAT',null),...difference}])
      await expect(resolveSmtpRouteProfile(bound)).rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
    }
    for(const row of [{...saved,receiver_ediel_id:'OTHER'},{...saved,is_enabled:false},{...saved,id:'replacement'},{...saved,company_id:'other'}]){
      configure([row])
      await expect(resolveSmtpRouteProfile(bound)).rejects.toThrow('ediel_ack_route_profile_required')
    }
    configure([saved])
    for(const raw_payload of [bound.raw_payload.replace("+SVAR1'",`+SVAR1++${app}'`),bound.raw_payload.replace('+OWN:ZZ+COUNTERPART','+OTHER:ZZ+COUNTERPART'),bound.raw_payload.replace('+CONTRL:','+APERAK:')])
      await expect(resolveSmtpRouteProfile({...bound,raw_payload})).rejects.toThrow('ediel_ack_route_profile_basis_required')
  })
  const ref='23-DGI-E66-T'
  const draft={companyId:company,ackProfile:{family:'UTILTS_ERR' as const,code:'UTILTS_ERR',environment:'test' as const,applicationReference:ref}}
  it.each(['ERR','UTILTS_ERR'])('uses the same %s profile from draft to persisted wire BGM',async(code)=>{
    configure([profile('selected','UTILTS_ERR',ref,code),profile('unrelated','UTILTS_ERR',ref,'E66')])
    await expect(getEdielRouteRuntimeByCommunicationRouteId(route,draft)).resolves.toMatchObject({route_profile_id:'selected'})
    const message=queued('UTILTS_ERR',ref,'ERR')
    await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:true})
    await expect(resolveSmtpRouteProfile(message)).resolves.toMatchObject({id:'selected'})
  })
  it('counts both UTILTS_ERR and ERR selectors when refusing an ambiguous profile',async()=>{
    configure([profile('selected','UTILTS_ERR',ref,'UTILTS_ERR'),profile('other','UTILTS_ERR',ref,'ERR')])
    await expect(getEdielRouteRuntimeByCommunicationRouteId(route,draft)).rejects.toMatchObject({code:'PGRST116'})
    const message=queued('UTILTS_ERR',ref,'ERR')
    await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:false,blocker:'ediel_route_profile_ambiguous'})
    await expect(resolveSmtpRouteProfile(message)).rejects.toMatchObject({code:'PGRST116'})
  })
})
describe('Sparad UTILTS med ERR ska följa kvittensvägen', () => {
  it.each([true, false])('kräver TLS utan S/MIME hela vägen genom kön, separat kvittensprofil %s', async dedicated => {
    const ref='23-DGI-E66-T'
    const message={...queued('UTILTS',ref,'ERR'),environment:'production' as const}
    const row={...profile('selected','UTILTS',ref,'ERR'),environment:'production',grid_owner_id:'owner',
      ...(dedicated ? {message_family:'EDIEL_ACK',application_reference:null,business_code:null,
        metadata:{replyFamily:'UTILTS'},grid_owner_id:null} : {}),
      encryption_mode:'none',transport_security_mode:'unencrypted',signing_mode:'none',tls_required:true,
      receiver_certificate_id:null,certificate_id:null,certificate_required:false}
    configure([row])
    await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:true,certificateId:null})
    expect(message).toMatchObject({message_family:'UTILTS',message_code:'ERR',application_reference:ref})
    for(const delta of [{tls_required:false},{encryption_mode:'smime',transport_security_mode:'required_encrypted'}]){
      configure([{...row,...delta}])
      await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:false,blocker:'grid_owner_receipt_tls_required'})
    }
  })
})

describe('literal mailbox query fixture',()=>{
  it.each(['a%b','a_b','a\\b','a\\'])('rejects an unescaped pattern %s',pattern=>{
    expect(()=>supabaseService.from('ediel_mailboxes').select('*').ilike('email_address',pattern))
      .toThrow('unescaped address')
  })
  it('decodes literal backslash, percent and underscore once',async()=>{
    const email='a\\%_b'
    io.mailboxes=[{company_id:company,email_address:email},{company_id:company,email_address:'a%_b'}]
    const {data}=await supabaseService.from('ediel_mailboxes').select('*')
      .ilike('email_address','a\\\\\\%\\_b').or('company_id.eq.'+company)
    expect(data).toEqual([io.mailboxes[0]])
  })
})

it.each(['CONTRL','APERAK'])('checks the queued %s encryption certificate against the actual route',async family=>{
  configure([{...profile('selected',family,app,family),certificate_required:true,receiver_certificate_id:'cert'}])
  const message=queued(family)
  const cert={id:'cert',company_id:company,scope:'tenant',environment:'test',owner_ediel_id:'COUNTERPART',
    status:'active',usage:'outbound_recipient',purpose:'encryption',message_family:family,fingerprint_sha256:'a'.repeat(64)}
  io.certificates=[cert]
  expect(await evaluateEdielRouteContract(message)).toMatchObject({ok:true,certificateFingerprint:cert.fingerprint_sha256})
  for(const [change,blocker] of [
    [{owner_subaddress:'NET'},'receiver_certificate_subaddress_mismatch'],
    [{usage:'inbound_sender'},'receiver_certificate_usage_mismatch'],
    [{purpose:'signing'},'receiver_certificate_purpose_mismatch'],
    [{company_id:route},'receiver_certificate_not_found'],
  ] as const){
    io.certificates=[{...cert,...change}]
    expect(await evaluateEdielRouteContract(message)).toMatchObject({ok:false,blocker,fingerprint:null,certificateFingerprint:null})
  }
})

it.each([['DDQ','Z03'],['DGI','Z13']])('uses the registered AGT PRODAT route for %s only',async(role,code)=>{
  const ref='23-'+role+'-PRODAT'
  const email='91100@ediel.se'
  configure([profile('selected','PRODAT',ref,code)])
  const runtime=io.views[0]
  Object.assign(runtime,{target_system:'ediel_portalen_agt',target_email:email,receiver_ediel_id:'91100',receiver_subaddress:'PRODAT',
    certificate_required:true,receiver_certificate_id:'cert',encryption_mode:'smime',transport_security_mode:'required_encrypted',tls_required:true})
  const message={...queued('PRODAT',ref,code),receiver_ediel_id:'91100',receiver_sub_address:'PRODAT',receiver_email:email}
  io.certificates=[{id:'cert',company_id:company,scope:'tenant',environment:'production',owner_ediel_id:'91100',
    owner_subaddress:'PRODAT',status:'active',usage:'outbound_recipient',purpose:'encryption',message_family:'PRODAT',fingerprint_sha256:'b'.repeat(64)}]
  expect(await evaluateEdielRouteContract(message)).toMatchObject({ok:true,certificateId:'cert'})
  for(const alias of ['receiver_subaddress','receiver_sub_address']){
    io.views=[{...runtime,receiver_message_subaddress:'PRODAT',[alias]:'OTHER'}]
    expect(await evaluateEdielRouteContract(message)).toMatchObject({ok:false,fingerprint:null})
  }
  for(const change of [{tls_required:false},{target_email:'other@example.invalid'},{transport_security_mode:'unencrypted'}]){
    io.views=[{...runtime,...change}]
    expect(await evaluateEdielRouteContract({...message,receiver_email:change.target_email??email})).toMatchObject({ok:false,fingerprint:null})
  }
  io.views=[{...runtime,target_system:'other'}]
  expect(await evaluateEdielRouteContract(message)).toMatchObject({ok:false,blocker:'receiver_certificate_environment_mismatch'})
})

it.each([
  ['CONTRL','23-DDQ-PRODAT'],['APERAK','23-DGI-PRODAT'],['UTILTS_ERR','23-DDQ-E66-T'],['CONTRL','23-DGI-E66-T'],
])('keeps an empty technical address on a queued %s for %s without wildcard matching',async(family,ref)=>{
  const selected={...profile('selected',family,ref,family),sender_sub_address:' ',sender_subaddress:null}
  const message={...queued(family,ref,family),sender_sub_address:null}
  configure([selected])
  await expect(evaluateEdielRouteContract(message)).resolves.toMatchObject({ok:true})
  await expect(resolveSmtpRouteProfile({...message,sender_sub_address:'OTHER'})).rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
  configure([{...selected,sender_subaddress:'OTHER'}])
  await expect(resolveSmtpRouteProfile(message)).rejects.toThrow('ediel_ack_route_profile_scope_mismatch')
})
