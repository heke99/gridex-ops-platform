'use client'

import { useEffect, useMemo, useState } from 'react'
import type { RelationsResponse } from '@/components/admin/customers/document-card/types'
import type { CustomerAuthorizationDocumentsCardProps } from '@/components/admin/customers/document-card/types'
import UploadForm from '@/components/admin/customers/document-card/UploadFormLazy'
import DocumentHistoryList from '@/components/admin/customers/document-card/DocumentHistoryList'
import { relationsFromResponse } from '@/components/admin/customers/document-card/helpers'

export default function CustomerAuthorizationDocumentsCard({
 customerId,
 sites,
 documents,
 powersOfAttorney,
 companyStaff = false,
 contracts = [],
}: CustomerAuthorizationDocumentsCardProps) {
 const [relations, setRelations] = useState<RelationsResponse>({
 gridOwnerDataRequests: [],
 outboundRequests: [],
 switchRequests: [],
 documentAuditLogs: [],
 })

 useEffect(() => {
 let cancelled = false

 async function loadRelations() {
 try {
 const response = await fetch(
 `/api/admin/customer-documents/relations?customerId=${encodeURIComponent(customerId)}`,
 {
 method: 'GET',
 cache: 'no-store',
 }
 )

 if (!response.ok) {
 if (!cancelled) setRelations(relationsFromResponse(null))
 return
 }

 const json = (await response.json()) as Partial<RelationsResponse>
 // One request carries the chain too: manual e-mail and audit paging.
 if (!cancelled) setRelations(relationsFromResponse(json))
 } catch {
 if (!cancelled) setRelations(relationsFromResponse(null))
 }
 }

 loadRelations()

 return () => {
 cancelled = true
 }
 }, [customerId])

 const documentsForRender = useMemo(() => {
 return [...documents].sort((a, b) => {
 if (a.status === 'active' && b.status !== 'active') return -1
 if (a.status !== 'active' && b.status === 'active') return 1
 return new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime()
 })
 }, [documents])

 return (
 <section className="grid gap-6 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
 <UploadForm customerId={customerId} sites={sites} documents={documents} companyStaff={companyStaff} contracts={contracts} />

 <div className="space-y-6">
 <DocumentHistoryList
 customerId={customerId}
 sites={sites}
 documentsForRender={documentsForRender}
 powersOfAttorney={powersOfAttorney}
 relations={relations}
 />
 </div>
 </section>
 )
}