import { adminProblem } from '@/lib/admin/adminProblem'
import { accessRefusal } from '@/lib/admin/accessRefusal'
import Link from 'next/link'
import { ElectricityChangesPreview } from './ElectricityChangesPreview'
import { redirect } from 'next/navigation'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { readFileDecision, readReview, type ArchivedReview } from '@/lib/actor-registry/registryReviewArchive'
import { readCommittedChanges, type CommittedChanges } from '@/lib/actor-registry/committedRegistryChanges'
import { approveActorFile, previewActorFile } from './actions'

export const dynamic = 'force-dynamic'
// Ett godkännande kör tre databasanrop efter varandra. Varje anrop får ta högst 60 sekunder.
export const maxDuration = 300

type Row = ArchivedReview['reviewPlan']['rows'][number]
const titles = { absent:'Saknas i eldelen', unclear:'Oklara uppgifter', changed:'Ändrade', new:'Nya', same:'Oförändrade' }
const label:Record<string,string> = {
  grid_owner:'Nätägare',electricity_supplier:'Elleverantör',balance_responsible:'Balansansvarig',
  role_missing:'Rollen saknas i eldelen',market_changed:'Marknaden har ändrats',
  legal_identity_changed:'Kontrollera juridiskt namn och organisationsnummer',
  owner_identity_changed:'Kontrollera nätägarens organisationsnummer',inactive_owner:'Nätägaren är avstängd',
  duplicate_owner:'Flera nätägare har samma id',unverified:'Underlaget är inte bekräftat',
  test_actor:'Testaktör',invalid_id:'Ogiltigt id',missing_actor:'Saknas i filen',gas_only:'Bara gas',
  unknown_market:'Oklar marknad',ambiguous_actor:'Flera aktörer',unknown_identity:'Oklar identitet',
  grid_owner_role_missing:'Elnätsrollen saknas',missing_route:'Adress saknas',ambiguous_route:'Flera adresser',
  incomplete_source:'Ofullständig uppgift',identity_mismatch:'Olika id',mandate_required:'Kontrollera ombud',
  route_unverified:'Ej verifierad',invalid_address:'Ogiltig adress',test_address:'Testadress',
  ediel_id_role_mismatch:'Elnätsrollen saknas',ediel_id_not_in_registry:'Saknas i filen',
  ediel_id_gas_market_only:'Bara gas',duplicate_grid_owner_ediel_id:'Flera nätägare har samma id',
  org_number_conflict:'Olika organisationsnummer',grid_owner_country_unconfirmed:'Land ej bekräftat',
  name_match_ambiguous:'Namnet är inte entydigt',name_matches_non_grid_owner:'Namnet matchar en annan roll',
  name_match_ediel_id_taken:'Liknande namn, id används redan',no_registry_match:'Ingen träff i filen',
  registry_without_prodat_route:'Adress för avtalsärenden saknas',registry_prodat_route_ambiguous:'Flera adresser för avtalsärenden',
  registry_utilts_route_ambiguous:'Flera adresser för mätvärden',verified_owner_contact_changed:'Verifierad kontakt ändras',
  registry_name_changed:'Namnet ändras',new_netowner_collides_with_existing:'Möjlig dubblett',
  name:'Namn',org_number:'Organisationsnummer',communication_email:'Mejladress',ediel_id:'Ediel-id',
  default_prodat_subaddress:'Underadress för avtalsärenden',default_utilts_subaddress:'Underadress för mätvärden',
}
const explain = (reason:string) => reason.split(' · ').map(k => Object.hasOwn(label,k) ? label[k] : k).join(' · ')
const date = (value:string) => new Date(value).toLocaleString('sv-SE',{timeZone:'Europe/Stockholm',timeZoneName:'short'})
const section = 'rounded-2xl border border-slate-200 bg-white p-5 space-y-3'
const heading = 'text-lg font-bold text-slate-950'

function fieldValue(field:string,value:string) {
  if (!field.startsWith('Väg ') || !value) return value || 'Tomt'
  return value.split('\n').map(line => {
    let fields: unknown
    try { fields = JSON.parse(line) } catch { return 'Vägen kan inte läsas' }
    if (!Array.isArray(fields) || fields.length !== 11 ||
        fields.some(v => v !== null && typeof v !== 'string')) return 'Vägen kan inte läsas'
    const [method,address,sub,unb,qualifier,party,partyQualifier,responsible,charset,syntax,ref] = fields
    return [
      [method,address].filter(Boolean).join(' '),
      'Underadress ' + (sub || 'saknas'),
      'UNB ' + [unb,qualifier].join(' / '),
      'Part ' + [party,partyQualifier,responsible].join(' / '),
      'Syntax ' + [charset,syntax].join(' / '),
      'Referens ' + (ref || 'saknas'),
    ].join('\n')
  }).join('\n\n')
}

function Values({items}:{items:Record<string,string>[]}) {
  if (!items.length) return <p>Ingen post</p>
  return items.map((item,index) => <dl key={index} className="space-y-1 break-words">
    {Object.entries(item).map(([field,value]) => <div key={field}>
      <dt className="font-medium">{Object.hasOwn(label,field) ? label[field] : field}</dt>
      <dd className="whitespace-pre-line text-slate-600">{fieldValue(field,value)}</dd>
    </div>)}
  </dl>)
}

function Comparison({id,name,before,after,notes}:{
  id:string;name:string;before:Row['before'];after:Row['after'];notes:string[]
}) {
  return <details className="border-t py-2 text-sm">
    <summary className="cursor-pointer break-words">
      <strong>{id || 'Id saknas'} · {name}</strong>
      {notes.length > 0 && <span className="ml-2 text-amber-900">{notes.join(' · ')}</span>}
    </summary>
    <div className="mt-3 grid gap-3 md:grid-cols-2">
      <div className="min-w-0 bg-slate-50 p-3"><h4 className="mb-2 font-bold">I registret vid jämförelsen</h4><Values items={before}/></div>
      <div className="min-w-0 bg-teal-50 p-3"><h4 className="mb-2 font-bold">I filen</h4><Values items={after}/></div>
    </div>
  </details>
}

function Reassessment({plan}:{plan:NonNullable<ArchivedReview['reviewPlan']['publication']>}) {
  const groups = [
    {name:'Roller',items:plan.entries.map(e=>({id:e.edielId,kind:explain(e.role),reasons:e.reasons}))},
    ...(['PRODAT','UTILTS'] as const).map(family=>({
      name:family,items:plan.routes.filter(r=>r.family===family)
        .map(r=>({id:r.edielId,kind:family,reasons:r.reason?[r.reason]:[]})),
    })),
  ]
  return <section className={section}>
    <h2 className={heading}>Omprövning av roller och vägar</h2>
    <p>Förslaget gäller el i produktion. En träff i filen behöver fortfarande kontrolleras mot bland annat uppdrag och certifikat. Inga vägar öppnas av filbeslutet.</p>
    {groups.map(({name,items})=>{
      const held=items.filter(r=>r.reasons.length)
      const candidates=items.filter(r=>!r.reasons.length)
      return <details key={name} className="rounded-lg border p-3">
        <summary className="cursor-pointer font-semibold">{name} · {held.length} föreslås spärrade · {candidates.length} för fortsatt kontroll</summary>
        <ul className="mt-2 text-sm">{[...held,...candidates].map(r=>
          <li key={r.id+'-'+r.kind} className="border-t py-2">{r.id} · {r.kind} · {r.reasons.length ?
            <strong className="text-amber-900">{r.reasons.map(explain).join(' · ')}</strong> : 'Fortsatt kontroll'}</li>)}</ul>
      </details>
    })}
  </section>
}

function Result({review,committed}:{review:Awaited<ReturnType<typeof readReview>>;committed:boolean}) {
  const {item,drift,age}=review
  const plan=item.reviewPlan
  const scope=plan.roleScope
  return <>
    <section className={section}>
      <h2 className={heading}>Privat granskningskopia</h2>
      <p>Skapad {date(item.generatedAt)} · {Math.floor(age.hours/24)} dygn och {age.hours%24} timmar gammal</p>
      <p>Sparad {date(item.receivedAt)}</p>
      <p className="break-all font-mono text-xs">SHA-256 {item.sourceSha256}</p>
      {age.warn && <p role="alert">Filen är minst en vecka gammal. Kontrollera om det finns en nyare fil i Edielportalen.</p>}
      {drift && !committed && <p role="alert">Registret har ändrats. Ladda upp filen igen för att jämföra med dagens uppgifter.</p>}
      <p>{plan.electricity} elposter · {plan.gas} gasposter utanför elurvalet · {plan.unknownMarket} med oklar marknad</p>
      {scope && <div className="space-y-1">
        <h3 className="font-bold">Rollurval före kontroll av uppgifterna</h3>
        <p>{scope.included} av {plan.electricity} elposter har minst en av de tre rollerna. {scope.outside} utanför urvalet.</p>
        <p>Nätägare {scope.owners} · Elleverantörer {scope.suppliers} · Balansansvariga {scope.balancing}</p>
        <p>Flera roller kan finnas på samma post. {scope.narrowed} poster har även andra roller som lämnas utanför.</p>
        <p>Testposter i urvalet {scope.test}. De får inte användas i produktion. Antalen visar inga godkända sändningsvägar.</p>
      </div>}
    </section>
    {plan.publication && <Reassessment plan={plan.publication}/>}
    <section className={section}>
      <h2 className={heading}>Jämförelse per Ediel-id</h2>
      <p>Öppna en rad för att jämföra uppgifterna. Saknade aktörer behöver granskas. Inga uppgifter raderas.</p>
      {(['absent','unclear','changed','new','same'] as const).map(change=>{
        const rows=plan.rows.filter(r=>r.change===change)
        return <details key={change} className="rounded-lg border p-3">
          <summary className="cursor-pointer font-semibold">{titles[change]} ({rows.length})</summary>
          {rows.map((r,n)=><Comparison key={n} id={r.id} name={r.after[0]?.Namn ?? r.before[0]?.Namn}
            before={r.before} after={r.after} notes={[...r.changed,...r.holds.map(explain)]}/>)}
        </details>
      })}
    </section>
    <section className={section}>
      <h2 className={heading}>Förslag för nätägarregistret ({plan.owners.length})</h2>
      <p>Även rader med varningar kan finnas bland förslagen. En adress i filen bekräftar varken ombudets uppdrag eller certifikatet.</p>
      {plan.owners.map((o,n)=><Comparison key={n} id={o.id} name={o.name}
        before={o.change==='Ny'?[]:[o.before]} after={[o.after]} notes={[o.change,...plan.flags.filter(f=>f.id===o.id).map(f=>explain(f.reason))]}/>)}
      <h3 className="font-bold">Behöver granskas ({plan.flags.length})</h3>
      <ul>{plan.flags.map((f,n)=><li className="border-t py-2 text-sm" key={n}>{f.id || 'Id saknas'} · {f.name} · {explain(f.reason)}</li>)}</ul>
    </section>
  </>
}

function committedPanel(saved:CommittedChanges) {
  return <section role="status" className={section}>
    <h2 className={heading}>Registerändringarna är genomförda</h2>
    <p>Sparades {date(saved.savedAt)} av {saved.savedBy}. Inga meddelanden har skickats.</p>
    <p className="break-all text-sm">Kvitto {saved.receipt}</p>
  </section>
}

function fileDecisionPanel(item:ArchivedReview,drift:boolean,saved:Awaited<ReturnType<typeof readFileDecision>>|undefined) {
  if (saved===undefined) return <p role="alert">{adminProblem('GX-AKTOR-FILBESLUT', 'Filbeslutet kan inte bekräftas.', 'verify')}</p>
  if (saved) return <section className={section}>
    <h2 className={heading}>Filen godkändes som underlag {date(saved.approvedAt)}</h2>
    <p>Det här kvittot gäller bara filen. Genomförda registerändringar har ett separat kvitto.</p>
    <p className="break-all text-sm">Kvitto {saved.decisionId}</p>
  </section>
  if (drift) return null
  if (!item.reviewPlan.roleScope) return <p role="alert">{adminProblem('GX-AKTOR-ROLLER', 'Den här kopian saknar rollurval. Ladda upp filen igen före beslut.', 'input')}</p>
  if (!item.reviewPlan.publication) return <p role="alert">{adminProblem('GX-AKTOR-KOPIA', 'Kopian saknar underlag för omprövning. Kontrollera att det är den fullständiga filen och jämför den igen före beslut.', 'input')}</p>
  return <details className={section}>
    <summary className="cursor-pointer">Avancerat – godkänn bara filen utan att ändra registret</summary>
    <form action={approveActorFile} className="mt-3 space-y-3">
    <h2 className={heading}>Ett beslut för alla bolag och roller</h2>
    <p>Du godkänner den granskade filen som gemensam källa för elmarknaden.
      Beslutet ändrar inga registeruppgifter och öppnar inga vägar. Det godkänner inga bolag eller certifikat.</p>
    <p>Testposter, gasposter och oklara uppgifter får inte användas för elutskick.
      Saknade aktörer behöver granskas och deras historik ska finnas kvar.</p>
    <details className="break-all text-xs">
      <summary>Kontrollsummor för det här beslutet</summary>
      <p>Original {item.sourceSha256}</p>
      <p>Register {item.snapshotSha256}</p>
      <p>Jämförelse {item.planSha256}</p>
    </details>
    {(['previewId','sourceSha256','snapshotSha256','planSha256'] as const).map(key=>
      <input key={key} type="hidden" name={key} value={item[key]}/>)}
    <button className="rounded-lg bg-teal-900 px-4 py-3 font-semibold text-white">Godkänn hela filen som underlag</button>
    </form>
  </details>
}

export default async function ReviewPage({searchParams}:{searchParams:Promise<{preview?:string;error?:string}>}) {
  const {roles,userId,companyId}=await requirePlatformAdminAccess()
  if (!roles.some(isPlatformSuperAdminRole)) redirect(accessRefusal.superAdmin)
  const {preview,error}=await searchParams
  const review = preview ? await readReview(userId,preview).catch(()=>null) : null
  const saved=review ? await readFileDecision(userId,review.item).catch(()=>undefined) : undefined
  const committed=review ? await readCommittedChanges(review.item.sourceSha256,companyId??null).catch(()=>undefined) : undefined
  return <main className="mx-auto max-w-5xl space-y-5 p-4 text-slate-800">
    <Link href="/admin/ediel/actors" className="underline">Till aktörsregistret</Link>
    <h1 className="text-2xl font-bold">Granska en ny aktörsfil</h1>
    <form action={previewActorFile} className={section}>
      <p>Originalet sparas privat för granskning. Registret, sändlåsen och bolagets godkännande påverkas inte.</p>
      <label className="block font-semibold">Välj companies.xml från Edielportalen
        <input className="mt-2 block w-full rounded-lg border p-3 text-sm" type="file" name="source" accept=".xml" required/>
      </label>
      <button className="rounded-lg bg-teal-900 px-4 py-3 font-semibold text-white">Spara och jämför</button>
    </form>
    {(error || (preview && !review)) && <p role="alert" className="rounded-lg bg-amber-100 p-4">
      {error === 'decision' ? adminProblem('GX-AKTOR-BESLUT', 'Det gick inte att bekräfta beslutet. Öppna den sparade jämförelsen igen.', 'verify') :
        error === 'file' ? adminProblem('GX-AKTOR-FIL', 'Välj en XML-fil på högst 16 MiB.', 'input') :
        preview ? adminProblem('GX-AKTOR-VISA', 'Granskningen kan inte visas. Om du nyss sparade ändringar kan de fortfarande bearbetas. Vänta ett par minuter och kontrollera länken.') :
        adminProblem('GX-AKTOR-GRANSKA', 'Det gick inte att bekräfta granskningen. Kontrollera originalfilens datum och format.', 'input')}
    </p>}
    {committed && committedPanel(committed)}
    {review && committed===undefined && <p role="alert" className="rounded-lg bg-amber-100 p-4">
      {adminProblem('GX-AKTOR-SPARAT', 'Det går inte att se om ändringarna redan är sparade.', 'verify')}
    </p>}
    {review && <Result review={review} committed={Boolean(committed)}/>}
    {review && Date.parse(review.item.generatedAt)>=Date.parse('2026-12-27T15:52:55Z') &&
      (!review.drift || !review.item.reviewPlan.publication) &&
      saved!==undefined && committed===null &&
      <ElectricityChangesPreview key={review.item.previewId} previewId={review.item.previewId}
        sourceSha256={review.item.sourceSha256}/>}
    {review && fileDecisionPanel(review.item,review.drift,saved)}
  </main>
}
