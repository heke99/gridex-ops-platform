import 'server-only'
import { CUSTOMER_CONTRACT_REGISTRATION_REQUIREMENT, type PermissionRequirement } from '@/lib/admin/accessModel'

/** Ägarbeslut 2026-12-22: samma krav som databasens gridex_assert_customer_contract_registration_v1. */
export const SEND_CONTRACT_SIGNATURE_REQUIREMENT: PermissionRequirement = CUSTOMER_CONTRACT_REGISTRATION_REQUIREMENT

export const SIGNATURE_COMPANY_NOT_OPERATIONAL =
  'Bolaget måste vara aktivt innan signeringslänken kan skickas.'
