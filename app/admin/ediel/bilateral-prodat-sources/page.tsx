import { adminProblem } from '@/lib/admin/adminProblem'
import { postgrestEq } from '@/lib/ediel/matching/postgrestFilter'
import {requireAdminPageAccess} from '@/lib/admin/guards'
import {createSupabaseServerClient} from '@/lib/supabase/server'
import {supabaseService} from '@/lib/supabase/service'
import {listBilateralAgreements} from '@/lib/ediel/production/bilateralAgreements'
import BilateralAgreements from './agreements'
import BilateralProdatWorkspace from './workspace'
export const dynamic='force-dynamic'
export default async function BilateralProdatPage({searchParams}:{searchParams:Promise<{artifactId?:string}>}){
 const access=await requireAdminPageAccess({allOf:['communication.read','contracts.read','metering.read']}),read=['communication.read','contracts.read','metering.read']
 if(!access.companyId||!read.every(p=>access.permissions.includes(p)))return <main className="p-6"><h1 className="text-xl font-semibold">Överenskommelser med nätföretag</h1><p>Välj ett bolag där du har behörighet att läsa kommunikation, avtal och anläggningar.</p></main>
 const db=await createSupabaseServerClient(),companyId=access.companyId
 const [points,agreements,packs,owners,startAgreements]=await Promise.all([
  db.from('metering_points').select('grid_area_code').eq('company_id',companyId).limit(1000),
  supabaseService.from('tenant_bilateral_agreements').select('id,environment,capability_code,source_reference').eq('company_id',companyId).eq('is_enabled',true).in('capability_code',['PRODAT:BILATERAL:own_end_h','PRODAT:BILATERAL:closure_request_lk']).limit(100),
  // Shared public catalog metadata after the actual server company/read guard.
  // Selection grants no source or bilateral authority; native scope rechecks it.
  supabaseService.from('ediel_rule_packs').select('id,guide_version,guide_revision').eq('family','PRODAT').eq('market','electricity').in('status',['active','transition']).eq('guide_version','26.A').eq('guide_revision','3').limit(20),
  supabaseService.from('grid_owners').select('id,name,environment').or(`company_id.is.null,${postgrestEq('company_id', companyId)}`).eq('is_active',true).in('environment',['test','production']).order('name').limit(500),
  // AV05: Z03H har ett eget godkännande av en superadmin och går inte genom arkivet nedanför.
  listBilateralAgreements({companyId,actorUserId:access.userId}).catch(()=>null),
 ])
 if(points.error||agreements.error||packs.error||owners.error||!startAgreements)return <main className="p-6"><h1 className="text-xl font-semibold">Överenskommelser med nätföretag</h1><p role="alert">{adminProblem('GX-EDIEL-BILATERAL-PRODAT-SOURCES-01', 'Bolagets överenskommelser, nätområden och valda anvisning kunde inte läsas med aktuell behörighet.', 'access')}</p></main>
 const params=await searchParams,write=['communication.write','contracts.read','metering.write'],gridAreas=[...new Set((points.data??[]).flatMap(p=>p.grid_area_code?[p.grid_area_code]:[]))].sort()
 return <main className="mx-auto max-w-4xl p-4 sm:p-6"><h1 className="mb-2 text-2xl font-semibold">Överenskommelser med nätföretag</h1><BilateralAgreements gridOwners={(owners.data??[]).map(o=>({id:o.id,label:`${o.name} · ${o.environment==='test'?'Test':'Produktion'}`}))} agreements={startAgreements}
   canWrite={write.every(p=>access.permissions.includes(p))} canApprove={access.isPlatformAdmin&&write.every(p=>access.permissions.includes(p))}/>
  <h2 className="mb-2 text-xl font-semibold">Övriga bilaterala förfaranden</h2><p className="mb-6">Arkivera den överenskomna profilens original. En annan behörig granskare prövar utfärdarintyg, förfarande, parter och giltighet. En godkänd profil registrerar ingen leverans och godkänner inget enskilt meddelande.</p>
  <BilateralProdatWorkspace choices={(packs.data??[]).map(p=>({rulePackId:p.id,label:`Anvisning ${p.guide_version}, revision ${p.guide_revision}`}))} agreements={agreements.data??[]} gridAreas={gridAreas} initialArtifactId={params.artifactId??''} canArchive={write.every(p=>access.permissions.includes(p))} canReview={[...write,'ediel.bilateral_profile.review'].every(p=>access.permissions.includes(p))}/>
 </main>
}
