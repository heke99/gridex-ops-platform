// r4456: C07, NY.55, TR.12, TR.14, TR.15
// Två olika händelser för samma tre bolag. Ett utgånget eget certifikat
// får fortfarande öppna gammal post. En otillgänglig katalog för motparten
// ska däremot ge en tidsbestämd väntan i utkorgen.
import type { PGlite } from '@electric-sql/pglite'
import forge from 'node-forge'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { A, ADMIN, B, C, createAlarmMailDatabase, id, seed } from './helpers/alarmMailDatabase'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { addProductionConstraints } from './helpers/r443ProductionForm'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, route: vi.fn(), provider: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
// Här börjar kön med tre redan godkända bolag. Aktivering och paus
// prövas med de riktiga besluten i sviten för produktionsaktivering.
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async (company: string, operation: string) => ({
  allowed: companies.includes(company) && operation === 'ediel.production.send',
}) }))
vi.mock('@/lib/ediel/config', async original => ({
  ...await original<object>(), getEdielRouteRuntimeByCommunicationRouteId: io.route,
}))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({
  fetchReceiverCertificatesFromExpisoft: async () => { throw new Error('Lokalt prov av katalogavbrott') },
}))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: async () => null }))
vi.mock('@/lib/ediel/transport/smtpThrottle', async original => ({
  ...await original<object>(), takeEdielSmtpToken: async () => ({ allowed: true, reason: 'token' }),
}))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/ediel/outbox/projectSentSources', () => ({ projectSentEdielSourceState: async () => undefined }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: async (message: { id: string; company_id: string }) => {
  io.provider(message.company_id, message.id)
  const at = new Date().toISOString()
  await seed(io.db, `update ediel_messages set status='sent',message_sent_at='${at}'
    where id='${message.id}' and company_id='${message.company_id}'`)
  return { messageId: '<local@example.invalid>', dispatchObservedAt: at, delivery: 'new_acceptance' }
} }))

import { clearInboundPrivateKeyCache } from '@/lib/ediel/security/privateCertificateStore'
import { unpackInboundSmimeIfNeeded } from '@/lib/ediel/transport/smime'
import { evaluateCertificateStatus } from '@/lib/ediel/security/certificateStatus'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { resolveProdatApplicationReferenceForProcess } from '@/lib/ediel/core/applicationReferenceResolver'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { evaluateEdielRouteContract } from '@/lib/ediel/outbox/routeContract'
import { claimEdielOutboxItemsWithProgress } from '@/lib/ediel/outbox/claimOutboxItems'
import { DIRECTORY_UNAVAILABLE } from '@/lib/ediel/outbox/directoryWait'
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'

const companies = [A, B, C]
const day = 86_400_000
beforeAll(async () => {
  vi.stubEnv('EDIEL_PRODUCTION_SMIME_P12_BASE64', '')
  io.db = await createAlarmMailDatabase(['20270102200000_ediel_crl_overdue_alarm',
    '20270102202000_ediel_certificate_affected_companies', '20270102211000_ediel_certificate_alarms'])
  await io.db.exec(addProductionConstraints(false))
  await seed(io.db, `
    insert into ediel_mailboxes(id,company_id,mailbox_name,email_address,is_shared_platform_mailbox,environment,is_active)
      values('${id(50)}',null,'prov','prov@example.invalid',true,'production',true);
    ${companies.map((company,i) => `
      insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value)
        values('${company}','production',gen_random_uuid(),'EdielId','${11111 * (i+1)}');
    `).join('')}`)
}, 300_000)
afterAll(async () => { clearInboundPrivateKeyCache(); vi.unstubAllEnvs(); await io.db?.close() })

// Den syntetiska nyckeln finns bara i den här processen.
function envelope(serial: string, expires: Date) {
  const keys = forge.pki.rsa.generateKeyPair(2048)
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = serial
  cert.validity.notBefore = new Date(Date.now() - 365 * day)
  cert.validity.notAfter = expires
  cert.setIssuer([{ name: 'commonName', value: 'syntetiskt prov' }])
  cert.setSubject(cert.issuer.attributes)
  cert.sign(keys.privateKey, forge.md.sha256.create())
  const bag = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], 'synthetic')
  vi.stubEnv('R4456_P12_' + serial, forge.util.encode64(forge.asn1.toDer(bag).getBytes()))
  vi.stubEnv('R4456_P12_PASS', 'synthetic')
  return (text: string) => {
    const mail = forge.pkcs7.createEnvelopedData()
    mail.addRecipient(cert)
    mail.content = forge.util.createBuffer(text)
    mail.encrypt()
    return 'Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name=smime.p7m\r\nContent-Transfer-Encoding: base64\r\n\r\n'
      + forge.util.encode64(forge.asn1.toDer(mail.toAsn1()).getBytes())
  }
}
const own = (n: number, days: number) => seed(io.db, `insert into ediel_certificates
  (id,company_id,scope,owner_ediel_id,certificate_fingerprint,serial_number,secret_reference,p12_secret_reference,p12_password_secret_ref,
    usage,environment,status,valid_from,valid_to,display_name)
  values('${id(n)}',null,'platform_shared','33333','f${n}','${n}','env:R4456_P12_${n}','env:R4456_P12_${n}','env:R4456_P12_PASS',
    'inbound_private','production','active',now()-interval '365 days',now()+interval '${days} days','prov')`)
const alarms = async () => (await io.db.query<{kind:string; urgent:boolean}>(`
  select kind,urgent from gridex_ops_alarm_mail_queue_v1() where kind like 'certificate%'`)).rows

it('varnar, larmar akut och öppnar post till både tidigare och nytt gemensamt certifikat', async () => {
  const old = envelope('1001', new Date(Date.now() - day))
  const current = envelope('1002', new Date(Date.now() + 300 * day))
  const letters = companies.map((_,i) => `UNB+UNOC:3+99999:ZZ+33333:ZZ+261224:1200+I${i}'NAD+DO+${11111*(i+1)}:SVK:260'UNZ+1+I${i}'`)
  const pending = letters.map(old)
  const read = (rawEmail: string) => unpackInboundSmimeIfNeeded({ rawEmail, environment:'production', companyId:null })
  await own(1001,40)
  expect((await io.db.query('select company_name from gridex_certificate_affected_companies_v1($1) order by company_name',[id(1001)])).rows)
    .toEqual(['Bolag A','Bolag B','Bolag C'].map(company_name=>({company_name})))
  expect(await alarms()).toEqual([{kind:'certificate_expiring',urgent:false}])
  await seed(io.db, "update ediel_certificates set valid_to=now()+interval '14 days'")
  expect(await alarms()).toEqual([{kind:'certificate_expiring',urgent:true}])
  await seed(io.db, "update ediel_certificates set valid_to=now()-interval '1 day',status='expired'")
  expect(await alarms()).toEqual([expect.objectContaining({urgent:true})])
  for (const [i,raw] of pending.entries()) expect(await read(raw)).toMatchObject({securityStatus:'decrypted',decryptedText:letters[i]})
  await own(1002,300)
  expect(await alarms()).toEqual([])
  clearInboundPrivateKeyCache()
  for (const [i,text] of letters.entries()) {
    for (const raw of [pending[i],current(text)]) expect(await read(raw)).toMatchObject({securityStatus:'decrypted',decryptedText:text})
  }
}, 90_000)

function route(receiver: string, certificate: string | null) {
  return { environment:'production', is_enabled:true, communication_route_active:true, receiver_ediel_id:receiver,
    target_email:'nat@example.invalid',encryption_mode:'smime',transport_security_mode:'required_encrypted',
    certificate_required:true,tls_required:true,receiver_certificate_id:certificate,certificate_id:certificate }
}
const recipientCertificate = (i: number, company: string, receiver: string, days: number) => seed(io.db, `
  insert into ediel_certificates(id,company_id,scope,owner_ediel_id,certificate_fingerprint,secret_reference,
    usage,purpose,environment,status,valid_from,valid_to)
  values('${id(i)}','${company}','tenant_owned','${receiver}','f${i}','public://synthetic',
    'outbound_recipient','encryption','production','active',now()-interval '30 days',now()+interval '${days} days')`)

it('håller UTILTS och skiljer ett utgånget certifikat från en otillgänglig katalog för PRODAT', async () => {
  for (const [i,company] of companies.entries()) {
    await recipientCertificate(510+i,company,'90000',-1)
    const message = {id:id(530+i),company_id:company,direction:'outbound',environment:'production',
      communication_route_id:id(540+i),receiver_ediel_id:'90000',receiver_email:'nat@example.invalid',message_family:'PRODAT',message_code:'Z03'} as EdielMessageRow
    io.route.mockResolvedValue(route('90000',id(510+i)))
    expect(await evaluateEdielRouteContract(message)).toMatchObject({ok:true,certificatePlaintext:true})
    expect(await evaluateEdielRouteContract({...message,message_family:'UTILTS',message_code:'E73'})).toMatchObject({ok:false})
    io.route.mockResolvedValue({...route('90000',id(510+i)),tls_required:false})
    expect(await evaluateEdielRouteContract(message)).toMatchObject({ok:false})
  }
})

it('provar kön på nytt efter katalogstoppet och lämnar varje rad till transporten i prioritetsordning en gång', async () => {
  const expiry = new Date()
  const expired = {status:'active',valid_from:new Date(expiry.getTime()-day).toISOString(),valid_to:expiry.toISOString()}
  expect(evaluateCertificateStatus(expired,new Date(expiry.getTime()-1)).isUsableForSmime).toBe(true)
  expect(evaluateCertificateStatus(expired,expiry).isUsableForSmime).toBe(false)
  // Rutterna är syntetiska. Ordinarie kod prövar mottagarens certifikat
  // och sparar väntan när katalogen inte kan nås.
  // A och B har egna leverantörskort men använder C som ombud. C sänder för egen räkning.
  const reference = resolveProdatApplicationReferenceForProcess('supplier_switch')
  const payload = (i: number) => EdifactEnvelopeCodec.encode({
    sender: '33333', receiver: '99999', senderQualifier: 'ZZ', receiverQualifier: 'ZZ',
    environment: 'production', applicationReference: reference, interchangeReference: `CERT${i}`, acknowledgementRequest: true,
    messages: [{ messageReference: 'M1', messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A',
      businessSegments: ['BGM+Z03+DOC+9+NA', 'DTM+137:202609301200:203', 'DTM+ZZZ:1:805',
        `NAD+FR+${11111*(i+1)}:160:SVK+++++++SE`, 'NAD+DO+99999:160:SVK+++++++SE',
        'LIN+1', 'DTM+92:202701150000:203', 'CCI++Z13', 'CAV+Z22'] }],
  })
  await seed(io.db, `
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
      values('${id(600)}','EdielId','33333',true);
    ${companies.map((company,i) => `
      insert into tenant_ediel_profiles(company_id,environment,is_enabled) values('${company}','production',true);
      insert into tenant_actor_roles(company_id,environment,actor_id,role_code)
        select company_id,environment,actor_id,'electricity_supplier' from tenant_actor_identifiers
        where company_id='${company}' and environment='production' and identifier_type='EdielId';
      insert into ediel_actor_settings(id,company_id,environment,actor_name,actor_ediel_id,ediel_id,actor_role,is_active,default_test_flag)
        values('${id(610+i)}','${company}','production','Prov','${11111*(i+1)}','${11111*(i+1)}','supplier',true,0);
      ${company === C ? '' : `
        insert into tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled,
          edi_agreement_reference,edi_agreement_signed_on,mandate_roles,svk_approved_on)
        values('${company}','production','${id(600)}','ediel_transport_agent',true,
          'prov-${i}',current_date-1,array['electricity_supplier'],current_date-1);`}
    `).join('')}`)
  let replaced = false
  io.route.mockImplementation(async (routeId: string, {companyId}: {companyId: string}) => {
    const index = companies.indexOf(companyId)
    if (index < 0 || routeId !== id(400+index)) return null
    return { ...route('99999',replaced ? id(500+index) : null), company_id: companyId,
      actor_setting_id: id(610+index), application_reference: reference }
  })
  await seed(io.db,companies.map((company,i)=>`
    insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,
        raw_payload,application_reference,rule_profile_version_id,rule_pack_checksum,sender_ediel_id,receiver_ediel_id,receiver_email,communication_route_id)
      values('${id(200+i)}','${company}','production','outbound','edifact','PRODAT','Z03','queued',$wire$${payload(i)}$wire$,'${reference}','${id(77)}',
        repeat('a',64),'33333','99999','nat@example.invalid','${id(400+i)}');
    insert into ediel_outbox(id,company_id,ediel_message_id,status,priority,lock_key,message_family,environment)
      values('${id(300+i)}','${company}','${id(200+i)}','queued',${[30,10,20][i]},'prov${i}','PRODAT','production');
  `).join(''))
  // Samma transportör ger inte A rätt att använda B:s aktörskort.
  const [first] = (await io.db.query<EdielMessageRow>('select * from ediel_messages where id=$1 and company_id=$2', [id(200), A])).rows
  io.route.mockResolvedValueOnce({ ...route('99999', null), company_id: A, actor_setting_id: id(611), application_reference: reference })
  expect(await evaluateEdielRouteContract(first)).toMatchObject({ ok: false, blocker: 'route_sender_subaddress_mismatch' })
  expect(io.provider).not.toHaveBeenCalled()
  const next = async () => (await claimEdielOutboxItemsWithProgress({ environment:'production', limit:1,workerId:'prov' })).items
  const order = [1,2,0]
  for (const ready of [false,true]) {
    if (ready) {
      for (const [i,company] of companies.entries()) await recipientCertificate(500+i,company,'99999',90)
      replaced = true
      expect(await next()).toEqual([])
      await seed(io.db, "update ediel_smtp_throttle_waits set not_before=now()-interval '1 minute'")
    }
    for (const i of order) {
      const [item] = await next()
      expect(item).toMatchObject({id:id(300+i),company_id:companies[i]})
      const result = await sendOutboxItem({actorUserId:ADMIN,outboxItemId:item.id,workerId:'prov',alreadyClaimed:true,
        sendAttemptId:item.current_send_attempt_id})
      expect(result).toMatchObject(ready ? {status:'sent'} : {status:'blocked',error:DIRECTORY_UNAVAILABLE})
    }
    expect(await next()).toEqual([])
    expect(io.provider.mock.calls).toEqual(ready ? order.map(i=>[companies[i],id(200+i)]) : [])
  }
  expect((await io.db.query("select count(*)::int n from ediel_outbox where status='sent'")).rows).toEqual([{n:3}])
}, 90_000)
