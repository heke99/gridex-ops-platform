import { formatSwedishTime } from '@/lib/time/swedishTime'
import type {
  CommunicationRouteRow,
  GridOwnerDataRequestRow,
  OutboundRequestRow,
} from '@/lib/cis/types'
import type {
  CustomerSiteRow,
  MeteringPointRow,
} from '@/lib/masterdata/types'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'

export type ResolutionSummary = {
  reasonTitle: string
  reasonText: string
  recommendation: string
  routeMatches: CommunicationRouteRow[]
  inactiveRouteMatches: CommunicationRouteRow[]
  globalActiveRoute: CommunicationRouteRow | null
  scopedActiveRoute: CommunicationRouteRow | null
  assignableRoutes: CommunicationRouteRow[]
}

export function tone(status: string): string {
  if (['acknowledged', 'ready', 'resolved', 'active'].includes(status)) {
    return 'bg-emerald-100 text-emerald-700'
  }
  if (['failed', 'cancelled', 'unresolved', 'missing_route', 'inactive'].includes(status)) {
    return 'bg-red-100 text-red-700'
  }
  if (['sent', 'submitted'].includes(status)) {
    return 'bg-emerald-100 text-emerald-700'
  }
  return 'bg-amber-100 text-amber-700'
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'

  return formatSwedishTime(value, { dateStyle: 'medium', timeStyle: 'short' })
}

export function siteLabel(siteId: string | null, sites: CustomerSiteRow[]): string {
  if (!siteId) return '—'
  return sites.find((site) => site.id === siteId)?.site_name ?? siteId
}

export function meteringPointLabel(
  meteringPointId: string | null,
  meteringPoints: MeteringPointRow[]
): string {
  if (!meteringPointId) return '—'
  return (
    meteringPoints.find((point) => point.id === meteringPointId)?.meter_point_id ??
    meteringPointId
  )
}

export function requestScopeLabel(requestType: OutboundRequestRow['request_type']): string {
  if (requestType === 'supplier_switch') return 'supplier_switch'
  if (requestType === 'customer_masterdata') return 'customer_masterdata'
  if (requestType === 'meter_values') return 'meter_values'
  return 'billing_underlay'
}

export function buildResolutionSummary(params: {
  request: OutboundRequestRow
  routes: CommunicationRouteRow[]
}): ResolutionSummary {
  const { request, routes } = params
  const scope = requestScopeLabel(request.request_type)

  const routeMatches = routes.filter((route) => route.route_scope === scope)
  const assignableRoutes = routeMatches.filter((route) => route.is_active)
  const scopedActiveRoute =
    routeMatches.find(
      (route) => route.is_active && route.grid_owner_id === request.grid_owner_id
    ) ?? null
  const globalActiveRoute =
    routeMatches.find(
      (route) => route.is_active && route.grid_owner_id === null
    ) ?? null
  const inactiveRouteMatches = routeMatches.filter(
    (route) =>
      !route.is_active &&
      (route.grid_owner_id === request.grid_owner_id || route.grid_owner_id === null)
  )

  if (!request.grid_owner_id && !globalActiveRoute && inactiveRouteMatches.length === 0) {
    return {
      reasonTitle: 'Nätägare och koppling saknas',
      reasonText:
        'Utskicket saknar nätägare och det finns ingen gemensam koppling att använda.',
      recommendation:
        'Öppna kundkortet och välj rätt nätägare på anläggningen.',
      routeMatches,
      inactiveRouteMatches,
      globalActiveRoute,
      scopedActiveRoute,
      assignableRoutes,
    }
  }

  if (!request.grid_owner_id && inactiveRouteMatches.length > 0 && !globalActiveRoute) {
    return {
      reasonTitle: 'Den gemensamma kopplingen är avstängd',
      reasonText:
        'Utskicket saknar nätägare och den gemensamma kopplingen är avstängd.',
      recommendation:
        'Välj rätt nätägare på anläggningen eller slå på den gemensamma kopplingen.',
      routeMatches,
      inactiveRouteMatches,
      globalActiveRoute,
      scopedActiveRoute,
      assignableRoutes,
    }
  }

  if (
    request.grid_owner_id &&
    !scopedActiveRoute &&
    inactiveRouteMatches.some((route) => route.grid_owner_id === request.grid_owner_id)
  ) {
    return {
      reasonTitle: 'Kopplingen till nätägaren är avstängd',
      reasonText:
        'Det finns en koppling till nätägaren men den är avstängd och kan inte väljas.',
      recommendation:
        'Öppna kopplingarna och slå på kopplingen till nätägaren.',
      routeMatches,
      inactiveRouteMatches,
      globalActiveRoute,
      scopedActiveRoute,
      assignableRoutes,
    }
  }

  if (routeMatches.length === 0) {
    return {
      reasonTitle: 'Kopplingen till nätägaren saknas',
      reasonText:
        'Det finns ingen koppling för den här sortens utskick.',
      recommendation:
        'Lägg till en koppling. Därefter kan utskicket skickas.',
      routeMatches,
      inactiveRouteMatches,
      globalActiveRoute,
      scopedActiveRoute,
      assignableRoutes,
    }
  }

  if (!scopedActiveRoute && !globalActiveRoute) {
    return {
      reasonTitle: 'Ingen koppling passar utskicket',
      reasonText:
        'Det finns kopplingar, men ingen som är påslagen för den här nätägaren.',
      recommendation:
        'Lägg till eller slå på en koppling för rätt nätägare.',
      routeMatches,
      inactiveRouteMatches,
      globalActiveRoute,
      scopedActiveRoute,
      assignableRoutes,
    }
  }

  return {
    reasonTitle: 'En koppling finns att välja',
    reasonText:
      'Det finns minst en koppling som passar. Kontrollera igen eller välj koppling själv.',
    recommendation:
      'Välj koppling nedan om du vet vilken som ska användas. Klicka annars på ”Kontrollera kopplingen igen”.',
    routeMatches,
    inactiveRouteMatches,
    globalActiveRoute,
    scopedActiveRoute,
    assignableRoutes,
  }
}

export function getPrimaryLink(params: {
  request: OutboundRequestRow
  switchRequests: SupplierSwitchRequestRow[]
  dataRequests: GridOwnerDataRequestRow[]
}): { href: string; label: string } {
  const { request, switchRequests, dataRequests } = params

  if (
    request.request_type === 'supplier_switch' &&
    request.source_type === 'supplier_switch_request' &&
    request.source_id
  ) {
    const match = switchRequests.find((row) => row.id === request.source_id)
    if (match) {
      return {
        href: `/admin/operations/switches/${match.id}`,
        label: 'Öppna leverantörsbytet',
      }
    }
  }

  if (request.source_type === 'grid_owner_data_request' && request.source_id) {
    const match = dataRequests.find((row) => row.id === request.source_id)
    if (match) {
      return {
        href: `/admin/operations/grid-owner-requests/${match.id}`,
        label: 'Öppna grid owner request detail',
      }
    }
  }

  return {
    href: `/admin/customers/${request.customer_id}`,
    label: 'Öppna kundkort',
  }
}