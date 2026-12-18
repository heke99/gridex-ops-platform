// Huvudplan H62: one Swedish name per role, the same in the permission model, the role
// catalogue and the company user/invitation options.
import { describe, expect, it } from 'vitest'
import { ROLE_PERMISSION_PROFILES } from '@/lib/admin/accessModel'
import { ROLE_CATALOG } from '@/lib/rbac/catalog'
import { COMPANY_USER_ROLE_OPTIONS, getCompanyUserRoleLabel } from '@/lib/tenant/companyUserRoles'

const EXPECTED: Record<string, string> = {
  super_admin: 'Plattformsägare',
  white_label_platform_admin: 'Partnerplattform',
  company_admin: 'Bolagsansvarig',
  admin: 'Administratör',
  operations_manager: 'Driftchef',
  operations_agent: 'Handläggare drift',
  customer_service_manager: 'Kundtjänstchef',
  customer_service_agent: 'Kundtjänst',
  sales_manager: 'Sälj',
  partner_manager: 'Partneransvarig',
  pricing_manager: 'Prisansvarig',
  pricing_approver: 'Prisgodkännare',
  compliance_manager: 'Efterlevnad',
  finance_readonly: 'Ekonomi (läsa)',
  executive_readonly: 'Ledning (läsa)',
  partner_api_user: 'Teknisk integration',
}

describe('H62: one Swedish name per role', () => {
  it('the permission model names every role as agreed', () => {
    const actual = Object.fromEntries(Object.entries(ROLE_PERMISSION_PROFILES).map(([key, profile]) => [key, profile.label]))
    expect(actual).toEqual(EXPECTED)
  })

  it('the role catalogue uses the same names', () => {
    for (const role of ROLE_CATALOG) {
      if (role.key === 'customer') {
        expect(role.label).toBe('Kund')
        continue
      }
      expect(role.label, role.key).toBe(EXPECTED[role.key])
    }
    // The catalogue lists every staff role except the platform-partner role, which it does not describe.
    expect(ROLE_CATALOG.filter((role) => role.key !== 'customer').map((role) => role.key).sort()).toEqual(
      Object.keys(EXPECTED).filter((key) => key !== 'white_label_platform_admin').sort(),
    )
  })

  it('the company user and invitation options use the same names', () => {
    expect(COMPANY_USER_ROLE_OPTIONS.length).toBeGreaterThan(0)
    for (const option of COMPANY_USER_ROLE_OPTIONS) {
      expect(option.label, option.value).toBe(EXPECTED[option.value])
      expect(getCompanyUserRoleLabel(option.value)).toBe(EXPECTED[option.value])
    }
  })

  it('no role name is English or a technical key', () => {
    for (const name of Object.values(EXPECTED)) {
      expect(name).not.toMatch(/manager|readonly|approver|admin\b|user\b|_/i)
    }
  })
})
