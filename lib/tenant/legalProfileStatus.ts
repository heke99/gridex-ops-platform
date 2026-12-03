/**
 * One Swedish status for the tenant legal profile, shared by the contracts page
 * and company settings (OPS-1711-10). A missing profile is never "complete".
 */
export type LegalProfileStatusInput = {
  completeness_status?: string | null
  missing_fields?: string[] | null
  review_required?: boolean | null
  reviewed_at?: string | null
  verified_at?: string | null
} | null | undefined

export type LegalProfileState = 'missing' | 'incomplete' | 'pending_review' | 'verified'

export function legalProfileState(profile: LegalProfileStatusInput): LegalProfileState {
  if (!profile) return 'missing'
  if ((profile.missing_fields ?? []).length > 0 || profile.completeness_status === 'incomplete') return 'incomplete'
  if (profile.review_required || !(profile.reviewed_at ?? profile.verified_at)) return 'pending_review'
  return 'verified'
}

export const LEGAL_PROFILE_HEADING: Record<LegalProfileState, string> = {
  missing: 'Juridikprofil saknas',
  incomplete: 'Juridikprofilen behöver kompletteras',
  pending_review: 'Juridikprofilen är komplett men väntar granskning',
  verified: 'Juridikprofilen är granskad och verifierad',
}

export const LEGAL_PROFILE_REVIEW_LABEL: Record<LegalProfileState, string> = {
  missing: 'Underlag saknas',
  incomplete: 'Komplettera underlaget först',
  pending_review: 'Ja',
  verified: 'Nej',
}
