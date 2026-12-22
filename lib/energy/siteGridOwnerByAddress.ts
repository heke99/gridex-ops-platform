import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { ensureLantmaterietExactAddressPoint, lantmaterietExactAddressConfigured } from '@/lib/energy/lantmaterietExactAddress'
import { resolveOpsPapiliteGridOwnerForSite } from '@/lib/energy/opsPrecisionGridOwnerResolution'

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/**
 * Finds the grid owner from a stored address, the same way as for a website
 * application: the postcode only when it lies safely inside one grid area,
 * otherwise the exact address point. An uncertain hit stores no grid owner.
 */
export async function resolveSiteGridOwnerByAddress(input: { companyId: string; customerId: string; siteId: string }): Promise<void> {
  const read = async () => {
    const { data, error } = await tenantSelect(input.companyId, 'customer_sites', 'street,postal_code,city,country,grid_owner_id,price_area_code,metadata,protected_identity')
      .eq('customer_id', input.customerId).eq('id', input.siteId).maybeSingle()
    if (error) throw error
    return data as Record<string, unknown> | null
  }
  const site = await read()
  if (!site || clean(site.grid_owner_id) || site.protected_identity === true) return
  const address = { street: clean(site.street), postalCode: clean(site.postal_code), city: clean(site.city), country: clean(site.country) ?? 'SE' }
  const postal = await resolveOpsPapiliteGridOwnerForSite({
    ...input, ...address, currentPriceArea: clean(site.price_area_code), metadata: (site.metadata ?? {}) as Record<string, unknown>,
  })
  if (postal.status === 'verified' && clean((await read())?.grid_owner_id)) return
  if (!lantmaterietExactAddressConfigured()) return
  const exact = await ensureLantmaterietExactAddressPoint(address)
  if (exact.status !== 'cached') return
  const { resolveEnergyContext } = await import('@/lib/energy/resolver')
  await resolveEnergyContext({ companyId: input.companyId, customerId: input.customerId, customerSiteId: input.siteId, ...address })
}
