import { CUSTOMER_DETAIL_PAGE_READ, hasPermissionRequirement } from '@/lib/admin/accessModel'
import { isPlatformAdminContext, requireAdminPageAccess } from '@/lib/admin/guards'
import { protectedCustomerAccess } from '@/lib/customers/protectedIdentity'
import { loadPoaSigningLinkCard, POA_SIGNING_LINK_PERMISSIONS } from '@/lib/customers/poaSigningLinkAdmin'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { PoaSigningLinkRevokeForm, PoaSigningLinkStartForm } from './PoaSigningLinkForm'

const STATUS_LABELS: Record<string, string> = {
  pending: 'Väntar på kunden', accepted: 'Godkänd', superseded: 'Ersatt av ny länk', revoked: 'Återkallad',
}

function dateTime(value: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value
    : new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(date)
}

/**
 * Customer card: send a separate fullmakt signing link for a signed contract
 * without a valid fullmakt (owner decisions D4, D7). Shown only to staff with
 * poa.write and customers.read, and only within the staff member's company.
 */
export default async function PoaSigningLinkPanel({ customerId }: { customerId: string }) {
  const access = await requireAdminPageAccess(CUSTOMER_DETAIL_PAGE_READ)
  if (!isPlatformAdminContext(access) && !hasPermissionRequirement(access.permissions, POA_SIGNING_LINK_PERMISSIONS)) return null
  const scope = await resolveAdminTenantReadScope(access)
  if (!scope.companyId) return null
  if (await protectedCustomerAccess({ companyId: scope.companyId, actorUserId: access.userId, customerId, subject: 'power_of_attorney' }) === 'denied') return null
  const card = await loadPoaSigningLinkCard(scope.companyId, customerId).catch(() => null)
  if (!card) return null
  const contracts = card.contracts.filter((contract) => !contract.hasValidPoa && contract.siteId)
  const informationOnly = contracts.filter((contract) => contract.facilityInformationPoa)
  const contractLabel = new Map(card.contracts.map((contract) => [contract.id, contract.label]))

  return (
    <section id="fullmaktslank" className="mt-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-semibold">Fullmakt via signeringslänk</h2>
      <p className="mt-1 text-sm text-slate-600">
        För signerade avtal utan giltig fullmakt för leverantörsbytet. {card.signerKind === 'authorized_representative'
          ? 'Företagskunden signerar genom en behörig företrädare.'
          : 'Kunden signerar själv (konsument eller enskild firma).'} En ny länk ersätter den tidigare.
      </p>
      {informationOnly.length > 0 ? (
        <p role="note" className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Kunden har en giltig fullmakt för anläggningen. Den räcker för att hämta anläggningsuppgifter från nätägaren, men den är inte
          kopplad till avtalet och kan inte användas för leverantörsbytet. Skicka en fullmaktslänk för {informationOnly.length === 1 ? 'avtalet' : 'avtalen'}{' '}
          {informationOnly.map((contract) => contract.label).join(', ')}.
        </p>
      ) : null}
      <div className="mt-4">
        {contracts.length > 0 ? (
          <PoaSigningLinkStartForm customerId={customerId} contracts={contracts} signerKind={card.signerKind} customerEmail={card.customerEmail}
            today={currentStockholmCalendarDate()} />
        ) : (
          <p className="text-sm text-slate-600">Inget signerat avtal saknar giltig fullmakt för leverantörsbytet.</p>
        )}
      </div>
      {card.links.length > 0 ? (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-slate-500">
              <tr><th className="py-2 pr-3">Avtal</th><th className="py-2 pr-3">Mottagare</th><th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Fullmaktens giltighet</th><th className="py-2 pr-3">Skapad</th><th className="py-2 pr-3">Öppnad</th>
                <th className="py-2 pr-3">Länken gäller till</th><th className="py-2" /></tr>
            </thead>
            <tbody>
              {card.links.map((link) => {
                const expired = link.expired
                return (
                  <tr key={link.id} className="border-t border-slate-100 align-top">
                    <td className="py-2 pr-3">{contractLabel.get(link.contractId) ?? '—'}</td>
                    <td className="py-2 pr-3">{link.recipientEmail}{link.signerKind === 'authorized_representative' ? ' (företrädare)' : ''}
                      {link.delivery === 'send_failed' ? <span className="block text-xs text-red-700">E-post kunde inte köas</span> : null}</td>
                    <td className="py-2 pr-3">{expired ? 'Utgången' : STATUS_LABELS[link.status] ?? link.status}
                      {link.acceptedAt ? <span className="block text-xs text-slate-500">{dateTime(link.acceptedAt)}</span> : null}</td>
                    <td className="py-2 pr-3">{link.poaValidity ? <>{link.poaValidity.label}
                      <span className="block text-xs text-slate-500">{link.poaValidity.periodLabel}</span></> : link.validityLabel ?? '—'}</td>
                    <td className="py-2 pr-3">{dateTime(link.createdAt)}</td>
                    <td className="py-2 pr-3">{dateTime(link.openedAt)}</td>
                    <td className="py-2 pr-3">{dateTime(link.expiresAt)}</td>
                    <td className="py-2">{link.status === 'pending' && !expired ? <PoaSigningLinkRevokeForm customerId={customerId} linkId={link.id} /> : null}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}
