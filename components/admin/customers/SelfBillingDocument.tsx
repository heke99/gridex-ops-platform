import { invoiceDecimal, invoiceMinorUnits } from '@/lib/pricing/exactInvoiceDecimal'
import type { Document } from '@/lib/production/selfBilling'

export function kronor(ore: string) {
  const value = BigInt(ore)
  const digits = String(value < BigInt(0) ? -value : value).padStart(3,'0')
  return (value < BigInt(0) ? '-' : '') + digits.slice(0,-2) + ',' + digits.slice(-2) + ' kr'
}
const money = (value: number | null) => value === null ? 'Ej fastställt' : kronor(String(invoiceMinorUnits(invoiceDecimal(value))))
const decimal = (n: string) => n.replace('.',',')
const kind = {invoice:'Faktura',adjustment:'Ändringsfaktura',credit:'Kreditfaktura'}

export default function SelfBillingDocument({document:d}: {document:Document}) {
  return <article className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
    <h4 className="font-bold">Självfakturering · {kind[d.kind]} {d.number}</h4>
    <p>{d.heading}</p>
    <p>{d.issuedOn} · {d.electronic ? 'Elektronisk' : 'Papper'}{d.sentOn ? ` · skickad ${d.sentOn}` : ''}</p>
    {d.originalNumber && <p>Avser tidigare faktura {d.originalNumber}</p>}
    <div className="grid gap-3 md:grid-cols-2">
      {([d.seller,d.buyer] as const).map((party,index) => <div key={index}>
        <strong>{index ? 'Köpare' : 'Säljare'}</strong>
        <p>{party.name}<br/>{party.street}<br/>{party.postalCode} {party.city} {party.country}</p>
        {!index && d.seller.vatNumber && <p>Momsnummer {d.seller.vatNumber}</p>}
      </div>)}
    </div>
    <p>Produktionsanläggning {d.point.facilityId} · Nätområde {d.point.gridArea} · Elområde {d.point.priceArea}</p>
    <p>{d.firstDay} – {d.lastDay}</p>
    {d.lines.map((l,i) => <div className="border-t pt-2" key={i}>
      <strong>{l.modelName} · {l.firstDay} – {l.lastDay}</strong>
      {l.totalKwh !== undefined && l.sharedKwh !== undefined && <p>Inmatat {decimal(l.totalKwh)} kWh · Delad el utan ersättning {decimal(l.sharedKwh)} kWh</p>}
      <p>{decimal(l.kwh)} kWh {l.averageOrePerKwh !== null && <>· {decimal(l.averageOrePerKwh)} öre/kWh före moms</>}</p>
      {l.adjustmentOrePerKwh && <p>I priset ingår justering med {decimal(l.adjustmentOrePerKwh)} öre/kWh.</p>}
      <p>{money(l.amountSekExVat)} före moms · Moms {l.vatPercent} % · {money(l.vatSek)}</p>
    </div>)}
    {d.totalKwh !== undefined && d.sharedKwh !== undefined && <p>Totalt {decimal(d.totalKwh)} kWh, varav {decimal(d.sharedKwh)} kWh utan ersättning på grund av eldelning.</p>}
    {d.groups.map((g,i) => <p key={i}>{money(g.amountSekExVat)} före moms · {g.vatText || ('Moms '+g.vatPercent+' %')} · {money(g.vatSek)}</p>)}
    <p className="font-semibold">{d.kind === 'adjustment' ? 'Skillnad' : 'Summa'} {decimal(d.kwh)} kWh · {kronor(d.amountOre)} före moms · Moms {kronor(d.vatOre)} · {kronor(d.totalOre)} inklusive moms</p>
    {d.fees.map((fee,i) => <p key={i}>{fee.description} · {fee.firstDay} – {fee.lastDay} · {money(fee.amountSekExVat)} före moms · Moms {fee.vatPercent} % · {money(fee.vatSek)}</p>)}
    <p>{d.approvalInstructions}</p>
    {d.objectionInstructions && <p>{d.objectionUntil && `Invänd senast ${d.objectionUntil}. `}{d.objectionInstructions}</p>}
  </article>
}
