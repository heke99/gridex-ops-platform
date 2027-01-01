import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { listCustomerContractsByCustomerId } from '@/lib/customer-contracts/db'
import { listCustomerContractDocuments } from '@/lib/customer-contracts/documents'
import { mergedReadIds } from '@/lib/customers/mergedReadIds'
import { protectedCustomerAccess } from '@/lib/customers/protectedIdentity'
import { withdrawalLastDayForDisplay } from '@/lib/time/withdrawalDeadline'
import { formatDateTime, statusLabel } from './helpers'

// KUND-1. Avtalen behåller sin ursprungliga ägare. De får inte bli valbara
// i huvudkortets formulär för ändring, signering eller avslut.
export async function MergedCardContracts({companyId,customerId,actorUserId}:{
  companyId:string; customerId:string; actorUserId:string
}) {
  const sources = (await mergedReadIds(companyId,[customerId])).filter(id => id !== customerId)
  const contracts = (await mapWithConcurrency(sources, 6, async id => {
    const access = await protectedCustomerAccess({companyId,actorUserId,customerId:id})
    if (access === 'denied') return []
    const rows = await listCustomerContractsByCustomerId(id,{companyId})
    return rows.filter(row => row.company_id === companyId && row.customer_id === id &&
      (row.signed_at || row.locked_at || ['signed','active','terminated','cancelled','expired'].includes(row.status)))
  })).flat()
  if (!contracts.length) return null
  const documents = await listCustomerContractDocuments(contracts.map(row=>row.id),{companyId})
  return <section className="space-y-3 rounded-3xl border bg-white p-5">
    <h3 className="font-semibold">Avtal från sammanslagna kundkort</h3>
    <p className="text-sm">De här avtalen ligger kvar på ursprungskorten och kan bara läsas här.</p>
    {contracts.map(contract => {
      const file = documents.find(doc => doc.customer_contract_id === contract.id &&
        doc.document_type === 'signed_contract_pdf' && /^[a-f0-9]{64}$/.test(doc.document_sha256 ?? '') &&
        doc.document_sha256 === contract.document_sha256)
      const deadline = withdrawalLastDayForDisplay(contract.withdrawal_deadline_at)
      return <article key={contract.id} className="space-y-1 border-t pt-3 text-sm">
        <h4 className="font-medium">{contract.contract_name} · {statusLabel(contract.status)}</h4>
        {contract.signed_at && <p>Tecknat {formatDateTime(contract.signed_at)}</p>}
        {deadline && <p>Sista ångerdag {deadline}</p>}
        {file && <a className="underline" href={`/api/admin/customer-contract-documents/${file.id}`}>Öppna signerat avtal</a>}
      </article>
    })}
  </section>
}
