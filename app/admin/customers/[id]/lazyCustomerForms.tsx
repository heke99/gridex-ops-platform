'use client'

import { lazy, Suspense, type ComponentProps } from 'react'

// Kundkortet prövar roll och vald flik på servern. Här hämtas bara koden
// för den valda fliken, även när själva fliken serverrenderas.
const SwitchOperations = lazy(() => import('@/components/admin/customers/CustomerSwitchOperationsCard'))
const AuthorizationDocuments = lazy(() => import('@/components/admin/customers/CustomerAuthorizationDocumentsCard'))

export function CustomerSwitchOperationsCard(props: ComponentProps<typeof SwitchOperations>) {
  return (
    <Suspense fallback={<p role="status">Läser in leverantörsbyten…</p>}>
      <SwitchOperations {...props} />
    </Suspense>
  )
}

export function CustomerAuthorizationDocumentsCard(props: ComponentProps<typeof AuthorizationDocuments>) {
  return (
    <Suspense fallback={<p role="status">Läser in fullmakter och avtal…</p>}>
      <AuthorizationDocuments {...props} />
    </Suspense>
  )
}
