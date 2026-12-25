'use client'

import dynamic from 'next/dynamic'

// Forms that only some customers and roles have. They load when they are shown, not with the
// rest of the customer page.
export const CustomerVatStatusForm = dynamic(() => import('./CustomerVatStatusForm'))
export const AgreementForm = dynamic(() => import('./SelfBillingForms').then((forms) => forms.AgreementForm))
export const ResponseForm = dynamic(() => import('./SelfBillingForms').then((forms) => forms.ResponseForm))
export const IssueForm = dynamic(() => import('./SelfBillingForms').then((forms) => forms.IssueForm))
export const ApproveAreaSeriesForm = dynamic(() => import('../ediel/ApproveAreaSeriesForm'))
export const ProductionProposal = dynamic(() => import('../production/ProductionProposal'))
export const CustomerSwitchCreatePanel = dynamic(() => import('./CustomerSwitchCreatePanel'))
