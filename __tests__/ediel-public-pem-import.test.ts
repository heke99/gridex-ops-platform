import { X509Certificate } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import forge from 'node-forge'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { functionDdl, readMigration, tableDdl } from './helpers/canonicalPgliteSchema'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { importEdielP12CertificateAction } from '@/app/admin/ediel/certificates/actions'
import { importPublicCertificatePem } from '@/lib/ediel/security/importP12Certificate'

const io = vi.hoisted(() => ({ from:vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (url:string) => { throw Error(decodeURIComponent(url)) }, unstable_rethrow: vi.fn(),
}))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminActionAccess: async () => ({ userId:'10000000-0000-4000-8000-000000000001' }),
}))
vi.mock('@/lib/ediel/testing/retestInvalidation', () => ({ invalidateEdielAgtReadiness: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService:io }))

const db = new PGlite()
const mailbox = 'synthetic@example.invalid'
const pin = 'synthetic'
let pem:string, bundle:Buffer
beforeAll(async()=>{
  const keys=forge.pki.rsa.generateKeyPair(2048), cert=forge.pki.createCertificate()
  cert.publicKey=keys.publicKey
  cert.serialNumber='0123'
  cert.validity.notBefore=new Date(Date.now()-86400000)
  cert.validity.notAfter=new Date(Date.now()+90*86400000)
  cert.setSubject([{name:'commonName',value:'Synthetic receiver'},{name:'emailAddress',value:mailbox}])
  cert.setIssuer(cert.subject.attributes)
  cert.sign(keys.privateKey,forge.md.sha256.create())
  pem=forge.pki.certificateToPem(cert)
  bundle=Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey,[cert],pin)).getBytes(),'binary')
  // Only the route lookup is a synthetic fixture. Run the existing public
  // certificate and recipient binding checks verbatim on the stored row.
  const source=readMigration('20270120679093_platform_recipient_trust.sql')
  await db.exec(`
    create role service_role;
    create schema gridex_certificate_trust;
    create schema gridex_ediel_readiness;
    ${tableDdl('public.ediel_certificates')}
    ${tableDdl('public.ediel_certificate_events')}
    create table ediel_parties(id uuid,ediel_id text,status text);
    create table ediel_route_profiles(company_id uuid,message_family text,counterparty_role text,environment text,mailbox text);
    grant all on all tables in schema public to service_role;
    ${functionDdl('gridex_ediel_readiness.certificate_is_fetched_v1')}
    ${functionDdl('gridex_certificate_trust.der_header_v1')}
    ${functionDdl('gridex_certificate_trust.certificate_serial_v1')}
    ${functionDdl('gridex_certificate_trust.certificate_fingerprint_v1')}
    ${functionDdl('gridex_certificate_trust.crl_issuer_v1')}
    ${functionDdl('gridex_certificate_trust.platform_public_pem_v1',source)}
    create function gridex_certificate_trust.platform_recipient_routes_v1(text,uuid)
      returns table(route_id uuid,owner_id uuid,actor_id uuid,family text,address text,subaddress text)
      language sql as $$select gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'PRODAT'::text,
        '${mailbox}'::text,'PRODAT'::text where $1='99999'$$;
    ${functionDdl('gridex_certificate_trust.platform_recipient_binding_v1',source)}
  `)
  io.from.mockImplementation(pgliteServiceClient(()=>db).from)
},30_000)
beforeEach(async()=>{
  await db.exec('truncate ediel_certificates,ediel_certificate_events')
  io.from.mockClear()
})
afterAll(async()=>db.close())

function form() {
  const values=new FormData()
  for (const [k,v] of Object.entries({scope:'platform_shared',environment:'production',certificateUsage:'outbound_recipient',
    certificatePurpose:'encryption',ownerEdielId:'99999',ownerSubaddress:'PRODAT',messageType:'PRODAT',
    mailboxEmail:mailbox,displayName:'Synthetic recipient'})) values.set(k,v)
  return values
}

it.each(['paste','file'])('stores only normalized public PEM and satisfies the unchanged register binding from %s',async source=>{
  const input=form(), original=' \n'+pem+'\r\n '
  if(source==='file') input.set('certificateFile',new File([original],'recipient.cer'))
  else input.set('certificateText',original)
  await expect(importEdielP12CertificateAction(input)).rejects.toThrow('certStatus=success')
  const rows=(await db.query('select * from ediel_certificates')).rows
  const leaf=new X509Certificate(pem), fp=leaf.fingerprint256.replaceAll(':','')
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    usage:'outbound_recipient',source:'pem_import',scope:'platform_shared',company_id:null,
    public_certificate_pem:leaf.toString(),fingerprint_sha256:fp,secret_reference:expect.stringMatching(/^public:\/\//),
    p12_secret_reference:null,private_key_secret_reference:null,p12_alias:null,
    p12_secret_ref:null,p12_password_secret_ref:null,private_key_secret_ref:null,
    is_private_material_available:false,has_private_material:false,needs_verification:false,
    metadata:{publicCertificateOnly:true,publicCertificatePem:leaf.toString(),p12SecretReference:null,
      privateKeySecretReference:null,p12Alias:null,isPrivateMaterialAvailable:false},
  })
  expect(io.from).not.toHaveBeenCalledWith('ediel_mailboxes')
  expect((await db.query('select event_type from ediel_certificate_events')).rows).toEqual([{event_type:'imported'}])
  const binding=async()=> (await db.query<{ok:boolean}>(`select
    gridex_certificate_trust.platform_recipient_binding_v1('99999',jsonb_build_array($1::text),false) is not null as ok`,
    [fp.toLowerCase()])).rows[0].ok
  expect(await binding()).toBe(true)
  await db.exec("update ediel_certificates set needs_verification=true")
  expect(await binding()).toBe(false)
})

it('rejects mixed blocks, appended bytes and unparsed material',async()=>{
  const der=new X509Certificate(pem).raw
  const extra=Buffer.concat([der,der]).toString('base64')
  for(const value of [pem+pem,'prefix'+pem,pem+'suffix',pem+'-----BEGIN PRIVATE KEY-----',
    '-----BEGIN CERTIFICATE-----\n'+extra+'\n-----END CERTIFICATE-----']) {
    await expect(importPublicCertificatePem({publicCertificatePem:value})).rejects.toThrow()
    const input=form()
    input.set('certificateText',value)
    await expect(importEdielP12CertificateAction(input)).rejects.toThrow('certStatus=error')
  }
  expect(io.from).not.toHaveBeenCalled()
})

it.each(['inbound_private','sender_signing'])('never turns a public certificate into %s material',async usage=>{
  const input=form()
  input.set('certificateUsage',usage)
  input.set('certificateText',pem)
  await expect(importEdielP12CertificateAction(input)).rejects.toThrow('certStatus=error')
  expect(io.from).not.toHaveBeenCalled()
})

it.each(['platform_shared','tenant_owned','route_specific'])('requires supported references for a private bundle in %s',async scope=>{
  for (const source of ['file','paste']) {
    const input=form()
    input.set('scope',scope)
    input.set('password',pin)
    input.set('certificateUsage','inbound_private')
    if(source==='file') input.set('certificateFile',new File([new Uint8Array(bundle)],'synthetic.pfx'))
    else input.set('certificateText',bundle.toString('base64'))
    await expect(importEdielP12CertificateAction(input)).rejects.toThrow('certStatus=error')
  }
  expect(io.from).not.toHaveBeenCalled()
})

it('rejects ambiguous uploads and unbound scopes before writing public material',async()=>{
  for (const scope of ['tenant_owned','route_specific','unknown','duplicate','mixed']) {
    const input=form()
    input.set('certificateText',pem)
    if (scope==='duplicate') input.append('scope','tenant_owned')
    else if(scope==='mixed') input.set('certificateFile',new File([pem],'other.pem'))
    else input.set('scope',scope)
    await expect(importEdielP12CertificateAction(input)).rejects.toThrow('certStatus=error')
  }
  expect(io.from).not.toHaveBeenCalled()
})
