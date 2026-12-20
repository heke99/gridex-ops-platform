// PRODAT F208 identifies the legal recipient. Transport is not evidence of
// identity. Only isolated catalog fixtures may omit this parameter entirely.
export function prodatLegalReceiver(code: string, id: string | null | undefined, catalogFixture?: string): string {
  const value = id === undefined ? catalogFixture : id
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) {
    throw new Error('prodat_legal_receiver_required:' + code)
  }
  return value
}

type Owner = {
  platform_market_actor_id?: string | null
  company_id?: string | null
  id: string
  ediel_id: string | null
  environment?: string | null
  is_active?: boolean
  lifecycle_status?: string | null
}

type Selection = {
  companyId: string
  code: string
  environment: string
  transport?: string
  signed?: string | null
  owner?: Owner | null
  switchOwner?: string | null
  siteOwner?: string | null
  pointOwner?: string | null
  storedSiteOwner?: string | null
  storedPointOwner?: string | null
}

// Check the selected owner before contact lookup and again against the stored rows at rendering.
// A legacy test selection is never sufficient for a production transaction.
function checkedOwner(input: Selection, refs: (string | null | undefined)[]) {
  const { owner, code, environment } = input
  if (!input.companyId?.trim() || !owner?.id?.trim() || (owner.company_id != null && owner.company_id !== input.companyId)
    || !input.switchOwner || refs.some(id => id != null && id !== owner.id)
    || (owner.environment != null && owner.environment !== environment)
    || owner.is_active === false || (owner.lifecycle_status != null && owner.lifecycle_status !== 'active')) {
    throw new Error('prodat_grid_owner_mismatch')
  }
  const recipient = prodatLegalReceiver(code, owner.ediel_id)
  if (environment !== 'test' && (environment !== 'production' || code !== 'Z03' ||
      owner.environment !== environment || owner.is_active !== true || owner.lifecycle_status !== 'active' ||
      refs.some(id => id !== owner.id))) throw new Error('prodat_grid_owner_evidence_required')

  return { owner, recipient }
}

export function assertSwitchRouteOwner(input: Pick<Selection,
  'companyId' | 'environment' | 'owner' | 'switchOwner' | 'siteOwner' | 'pointOwner'>): void {
  checkedOwner({ ...input, code: 'Z03' }, [input.switchOwner, input.siteOwner, input.pointOwner])
}

export function switchLegalReceiver(input: Selection): string {
  const { code } = input
  const { owner, recipient } = checkedOwner(input, [
    input.switchOwner, input.siteOwner, input.pointOwner, input.storedSiteOwner, input.storedPointOwner,
  ])
  if (code !== 'Z03') return recipient

  // The adapter has already matched the signed recipient against the BRP
  // source. A registry-linked grid row may hold the interchange party instead.
  // Never return that transport value as a substitute for the signed party.
  const signed = prodatLegalReceiver(code, input.signed)
  if (signed !== recipient && (recipient !== input.transport || !owner.platform_market_actor_id?.trim()
    || (owner.company_id !== null && owner.company_id !== input.companyId))) throw new Error('prodat_grid_owner_agreement_mismatch')
  return signed
}

export function validProdatGridArea(value: string | null | undefined): value is string {
  return typeof value === 'string' && Array.from(value).length === 3 && !/[\s\u0000-\u001f\u007f-\u009f]/.test(value)
}

// Z03 uses the same scoped agreement as the signed recipient. A site can
// contain several points, so its area cannot override that declaration.
export function switchGridArea(signed: string | null | undefined, point: string | null | undefined): string {
  if (!validProdatGridArea(signed) ||
      (point != null && point !== signed)) throw new Error('prodat_switch_grid_area_mismatch')
  return signed
}
