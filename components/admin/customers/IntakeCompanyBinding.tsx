'use client'

import { createContext, useContext, type ReactNode } from 'react'

const IntakeCompany = createContext<string | null>(null)

export function IntakeCompanyBinding({ companyId, children }: { companyId: string | null; children: ReactNode }) {
  // Remount the file picker, manual form and preview together on a company switch.
  return <IntakeCompany.Provider key={companyId} value={companyId}>{children}</IntakeCompany.Provider>
}

export function IntakeCompanyField() {
  const companyId = useContext(IntakeCompany)
  return companyId ? <input type="hidden" name="intake_rendered_company_id" value={companyId} /> : null
}

export function useIntakeCompanyId() {
  return useContext(IntakeCompany)
}
