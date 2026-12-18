// Huvudplan H61: the staff and platform menus use plain Swedish names, without English words or
// build leftovers. Calls the real menu. Ediel, inbound-mail and API-client items are owned
// elsewhere and are listed explicitly until their owners rename them.
import { describe, expect, it } from 'vitest'
import { getAdminNavigationGroups, type AdminNavigationMode } from '@/lib/admin/navigation'

const OWNED_ELSEWHERE = /^(ediel\.|ediel_|inbound_mail\.|manual_mailboxes|mail_review|manual_requests|outbound_unresolved|api_clients|communication_routes|network_owners|grid_owner_agreements|platform_runtime|partner_routes|certificate_|transport_exception_alarms|energy_sharing)/
const ENGLISH = /\b(readiness|go-live|audit|logs?|rbac|operations|governance|workspace|white-label|usage|platform|tenant|dashboard|batch|foundation)\b/i

function items(mode: AdminNavigationMode) {
  return getAdminNavigationGroups({ permissions: [], roles: ['super_admin', 'white_label_platform_admin'], isPlatformAdmin: true, mode })
}

describe('H61: menu names are plain Swedish', () => {
  for (const mode of ['company_view', 'platform_view'] as const) {
    it(`${mode}: group titles and item names carry no English or build words`, () => {
      const offenders: string[] = []
      for (const group of items(mode)) {
        if (!/^Ediel|^Inbound|^Routes/.test(group.title) && ENGLISH.test(group.title)) offenders.push(`group ${group.title}`)
        for (const item of group.items) {
          if (OWNED_ELSEWHERE.test(item.key)) continue
          if (ENGLISH.test(item.label)) offenders.push(`${item.key}: ${item.label}`)
        }
      }
      expect(offenders).toEqual([])
    })
  }

  it('uses the agreed names for the renamed items', () => {
    const labels = new Map(items('platform_view').flatMap((group) => group.items.map((item) => [item.key, item.label] as const)))
    expect(labels.get('audit')).toBe('Revisionslogg')
    expect(labels.get('roles')).toBe('Roller och behörigheter')
    expect(labels.get('go_live')).toBe('Starta bolag i drift')
    expect(labels.get('customers.intake')).toBe('Registrera kund')
    const company = new Map(items('company_view').flatMap((group) => group.items.map((item) => [item.key, item.label] as const)))
    expect(company.get('billing')).toBe('Fakturor')
    expect(company.get('company_settings')).toBe('Bolagsinställningar')
  })
})
