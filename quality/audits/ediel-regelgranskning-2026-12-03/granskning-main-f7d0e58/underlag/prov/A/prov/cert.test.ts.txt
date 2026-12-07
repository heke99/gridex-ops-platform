// Prov: CERT-SKI, CERT-CP-SPÄRR, CERT-CP-CA-NYCKEL mot verifyEdielCertificateTrust (WT f7d0e58)
import {readFileSync,writeFileSync} from 'node:fs'
import {X509Certificate} from 'node:crypto'
import {verifyEdielCertificateTrust} from '@/lib/ediel/security/certificateTrust'
const D='granskning2/A/prov/certs/'
const r=(f:string)=>readFileSync(D+f,'utf8')
const fp=(p:string)=>new X509Certificate(p).fingerprint256.replaceAll(':','').toLowerCase()
const scope={companyId:'c1',environment:'production' as const,receiverEdielId:'12345'}
const auth=(leaf:string,crls:string[],anchors=[r('ca.pem')])=>({...scope,registrationId:'reg',registerVersion:'v1',originalReference:'o',originalSha256:'a'.repeat(64),authorizationReference:'x',
 validFrom:'2020-01-01T00:00:00Z',validTo:'2099-01-01T00:00:00Z',recipientFingerprints:[fp(leaf)],anchors,intermediates:[],crls})
it('cert',async()=>{
 const out:Record<string,unknown>={}
 const run=async(k:string,leafF:string,crls:string[],anchors?:string[])=>{const leaf=r(leafF);out[k]=await verifyEdielCertificateTrust({scope,leafPem:leaf,authority:auth(leaf,crls,anchors)})}
 await run('ski_ok',            'ski.pem', [r('crl_empty.pem')])
 await run('okand_kritisk_ext', 'crit.pem',[r('crl_empty.pem')])
 await run('spärrad',           'rev.pem', [r('crl_rev.pem')])
 await run('crl_saknas_for_utf','ski.pem', [r('ca2/crl.pem')])
 await run('fel_rot',           'ski.pem', [r('crl_empty.pem')],[r('ca2/ca.pem')])
 await run('ingen_crl',         'ski.pem', [])
 writeFileSync(D+'../cert.out.json',JSON.stringify(out,null,1))
})
