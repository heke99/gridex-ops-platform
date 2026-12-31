import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { platformIssuerOverview } from '@/lib/ediel/security/issuerReview'
import IssuerReview from './IssuerReview'
import { approveIssuerAction, revokeIssuerAction } from './issuer-actions'

export default async function IssuerPanel() {
  const {userId,roles,isPlatformAdmin}=await requirePlatformAdminAccess()
  if(isPlatformAdmin!==true && !roles?.some(isPlatformSuperAdminRole)) return null
  const items=await platformIssuerOverview(userId).catch(()=>null)
  if(!items) return <p role="alert">Det gick inte att läsa vilka utfärdare som är godkända. Läs in sidan igen.</p>
  return <section className="space-y-4">
    <h2 className="text-xl font-semibold">Utfärdare för Ediel</h2>
    <p>En superadmin kan godkänna en rot för alla bolag. För v3 jämför servern rotcertifikatet med den offentliga delen av er P12.
      För v2 behöver du ett oberoende fingeravtryck. Be <a className="underline" href="https://eid.expisoft.se/kontakta-oss/">Expisofts support</a> om hela SHA-256 för Steria AB, EDIEL CA v2, och en ärendereferens.
      Skicka aldrig in din P12-fil eller något lösenord.</p>
    {items.map(({issuer,name,previous})=><div key={name} className="space-y-3">
      {issuer ? <IssuerReview issuer={issuer} approveAction={approveIssuerAction} revokeAction={revokeIssuerAction}/> :
        <p role="alert">{name} · Roten eller spärrlistan kunde inte kontrolleras. Inget nytt beslut kan fattas.</p>}
      {previous.map(d=><IssuerReview key={d.id} revokeAction={revokeIssuerAction} issuer={{
        name:name+' · Tidigare beslut',reviewId:d.id,decision:d,
        root:{subject:name,issuer:name,sha256:d.fingerprint,source:'Sparat beslut',validFrom:d.validFrom,validTo:d.validTo},
        crlSources:[],intermediates:[],blockedReason:'Här visas det sparade beslutet. Det går fortfarande att återkalla ett befintligt godkännande.',
      }}/>)}
    </div>)}
  </section>
}
