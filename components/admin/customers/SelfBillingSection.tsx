import { readSelfBillingCard, selfBillingRpc, type Configuration } from '@/lib/production/selfBilling'
import SelfBillingDocument, { kronor } from './SelfBillingDocument'
import { AgreementForm, IssueForm, ResponseForm } from './lazyCustomerForms'

const holdText: Record<string,string> = {
  sharing_review:'Kontrollera anmälan om delad el, mottagarnas andelar och kvartsvärden. Begär komplettering om något saknas.',
  mandate_missing:'Kontrollera bolagets uppdrag.', cancelled:'Mottagningen har upphört eller ändrats.',
  vat_status_missing:'Kundens momsstatus saknas.',vat_status_needs_decision:'Momsstatusen behöver granskas.',
  vat_limit_exceeded:'Kontrollera kundens årsomsättning.',spot_price_missing:'Kvartspriser saknas.',
  model_invalid:'Kontrollera prismodellen.',contract_price_unconfirmed:'Prisuppgifterna för avtalet behöver granskas.',
  legacy_underlay_exists:'Det finns redan ett annat underlag för perioden.', fee_vat_unconfirmed:'Bekräfta momsen på avgiften.',
}
export default async function SelfBillingSection({actorUserId,companyId,customerId,canWrite,privateCustomer=false}:{
  actorUserId:string;companyId:string;customerId:string;canWrite:boolean;privateCustomer?:boolean
}) {
  const scope = {companyId,customerId}
  const card = await readSelfBillingCard({...scope,actorUserId}).catch(()=>null)
  if (!card) return <p role="alert">Det gick inte att läsa kundens självfakturor.</p>
  const config = canWrite ? await selfBillingRpc<Configuration>('ediel_read_self_billing_v1',{
    p_company_id:companyId,p_actor_user_id:actorUserId,p_customer_id:customerId,
  }).catch(()=>null) : null
  const agreement = config?.agreement
  const accepted = agreement?.choice==='accepted'
  if (!canWrite && !card.documents.length && !card.statements.length) return null
  return <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 text-sm shadow-sm">
    <h3 className="text-lg font-semibold">Självfakturering av elproduktion</h3>
    {canWrite && !config && <p role="alert">Kundens avtal kunde inte läsas.</p>}
    {config && <details>
      <summary className="cursor-pointer font-semibold">{accepted ? 'Kunden har godkänt självfakturering' :
        agreement?.choice==='own_invoice'?'Kunden fakturerar själv':agreement?.choice==='revoked'?'Medgivandet är återkallat':'Kundens val saknas'}</summary>
      {accepted && config.settings?.id!==agreement.settingsId && <p>Kundens avtal avser en tidigare version. Kontrollera villkoren före en ändring.</p>}
      {agreement && <p>Registrerat beslut från {agreement.agreedOn} · {agreement.evidenceReference}</p>}
      {!config.settings && <p>Bolaget behöver först ange villkoren för självfakturering.</p>}
      <AgreementForm {...scope} configuration={config} privateCustomer={privateCustomer}/>
    </details>}
    {card.statements.filter(s=>!s.issued).map(s=><div key={s.id} className="space-y-2 border-t pt-3">
      <p className="font-semibold">{s.periodMonth} · {s.facilityId} {s.totalOre!==null && '· '+kronor(s.totalOre)+' inklusive moms'}</p>
      {s.holds.map((h,i)=><p key={i}>{holdText[h.code]??'Underlaget behöver granskas.'}</p>)}
      {accepted && (s.invoiceable || s.cancellation) && <IssueForm {...scope} statementId={s.id} electronic={agreement?.electronicConsent===true}/>}
      {canWrite && (agreement?.choice==='revoked' || agreement?.choice==='own_invoice') &&
        s.correctionOf && (s.invoiceable || s.cancellation) &&
        <IssueForm {...scope} statementId={s.id} electronic={false} correctionOf={s.correctionOf}/>}
    </div>)}
    {card.documents.map(d=><details key={d.id} className="space-y-3 border-t pt-3">
      <summary className="cursor-pointer">{d.issuedOn} · {d.number} · {kronor(d.totalOre)}</summary>
      <SelfBillingDocument document={d}/>
      {card.responses.filter(r=>r.documentId===d.id).map(r=><p key={r.id}>{r.receivedOn} · {r.response==='accepted'?'Kunden godkände fakturan':'Kunden invände mot fakturan'}</p>)}
      {canWrite && <ResponseForm {...scope} documentId={d.id}/>}
    </details>)}
  </section>
}
