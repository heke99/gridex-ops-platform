import type { CustomerPortalContext } from './types'

/** NY.53, NY.57. Namn och kontaktuppgifter gäller bara inom det valda bolaget. */
export function portalDisplayBranding({ companyId, customerIds, branding }: CustomerPortalContext) {
  const own = companyId && customerIds.length && branding?.companyId === companyId ? branding : null
  return {
    brandName: own?.brandName || 'din elhandlare',
    portalName: own?.portalName || 'Kundportal',
    supportHref: own?.supportEmail ? `mailto:${encodeURIComponent(own.supportEmail).replace(/%40/g, '@')}` : null,
  }
}
