'use server'

import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { requireCompanyOperationalActionAccess, requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { callSourceStatement, readSignedAgreement, SOURCE_STATEMENT_RIGHTS, sourceStatementErrorText } from '@/lib/operations/sourceStatements'
import { isUuid } from '@/lib/validation/uuid'

type State = { ok: boolean; message: string }
const MAX_BYTES = 10 * 1024 * 1024
const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim()

async function run(form: FormData, work: (scope: { p_company_id: string; p_actor_user_id: string }) => Promise<string>, extra: string[] = []): Promise<State> {
  const companyId = text(form, 'company_id')
  try {
    if (!isUuid(companyId)) return { ok: false, message: 'Bolag saknas.' }
    const actor = await requireCompanyOperationalActionAccess(companyId, { allOf: [...SOURCE_STATEMENT_RIGHTS, ...extra] })
    const message = await work({ p_company_id: companyId, p_actor_user_id: actor.userId })
    revalidatePath('/admin/company-settings')
    return { ok: true, message }
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof Error && /^(Forbidden|Unauthorized)$/.test(error.message)) return { ok: false, message: 'Du saknar behörigheten som krävs i bolaget.' }
    return { ok: false, message: sourceStatementErrorText(error) }
  }
}

async function documentFields(form: FormData) {
  const file = form.get('document')
  if (!(file instanceof File) || file.size < 5 || file.size > MAX_BYTES) throw new Error('Välj dokumentet som pdf, högst 10 MB.')
  return { documentName: file.name.slice(0, 300) || 'dokument.pdf', documentBase64: Buffer.from(await file.arrayBuffer()).toString('base64') }
}

export async function registerSourceIssuerAction(_: State, form: FormData): Promise<State> {
  return run(form, async (scope) => {
    const network = text(form, 'purpose') === 'network_registry'
    await callSourceStatement('gridex_register_source_issuer_v1', { ...scope, p_registration: {
      environment: text(form, 'environment'), purpose: network ? 'network_registry' : 'own_statements', authorityReference: text(form, 'authority_reference'), validFrom: text(form, 'valid_from'), validTo: text(form, 'valid_to'),
      ...(network ? { networkActorId: text(form, 'network_actor_id'), receivedKeyHex: text(form, 'received_key').replace(/\s/g, ''), receivedRegistryVersion: text(form, 'registry_version') } : { representativeUserId: text(form, 'representative_user_id') }),
      ...await documentFields(form),
    } })
    return 'Registrerat. En annan person ska nu granska dokumentet och godkänna.'
  })
}

export async function decideSourceIssuerAction(_: State, form: FormData): Promise<State> {
  const approve = text(form, 'decision') === 'approve'
  return run(form, async (scope) => {
    await callSourceStatement('gridex_decide_source_issuer_v1', { ...scope, p_registration_id: text(form, 'registration_id'), p_approve: approve, p_reason: text(form, 'reason') })
    return approve ? 'Godkänt.' : 'Avslaget.'
  })
}

export async function withdrawSourceIssuerAction(_: State, form: FormData): Promise<State> {
  return run(form, async (scope) => {
    await callSourceStatement('gridex_withdraw_source_issuer_v1', { ...scope, p_registration_id: text(form, 'registration_id'), p_reason: text(form, 'reason') })
    return 'Återkallat. Uppgifter som lämnats med bemyndigandet gäller inte längre.'
  })
}

export async function registerBalanceAgreementAction(_: State, form: FormData): Promise<State> {
  return run(form, async (scope) => {
    await callSourceStatement('gridex_register_balance_agreement_v1', { ...scope, p_agreement: { environment: text(form, 'environment'), brpEdielId: text(form, 'brp_ediel_id'), reference: text(form, 'reference'),
      validFrom: text(form, 'valid_from') || null, validTo: text(form, 'valid_to') || null, ...await documentFields(form) } })
    return 'Balansavtalet är registrerat.'
  })
}

export async function registerBalanceRegistryExtractAction(_: State, form: FormData): Promise<State> {
  return run(form, async (scope) => {
    await callSourceStatement('gridex_register_balance_registry_extract_v1', { ...scope, p_extract: { environment: text(form, 'environment'), brpEdielId: text(form, 'brp_ediel_id'), registryVersion: text(form, 'registry_version'),
      sourceReference: text(form, 'source_reference'), gridAreas: form.getAll('grid_areas').map(String), ...await documentFields(form) } })
    return 'Registerutdraget är registrerat. En annan person ska nu granska det.'
  })
}

export async function decideBalanceRegistryExtractAction(_: State, form: FormData): Promise<State> {
  const approve = text(form, 'decision') === 'approve'
  return run(form, async (scope) => {
    await callSourceStatement('gridex_decide_balance_registry_extract_v1', { ...scope, p_extract_id: text(form, 'extract_id'), p_approve: approve, p_reason: text(form, 'reason') })
    return approve ? 'Godkänt.' : 'Avslaget.'
  })
}

/** The named representative states one fact for one agreement. Another person reviews it before it can be used. */
export async function submitOwnSourceStatementAction(_: State, form: FormData): Promise<State> {
  return run(form, async (scope) => {
    if (text(form, 'attest') !== 'yes') throw new Error('Bekräfta att uppgiften är riktig enligt avtalet.')
    const contractId = text(form, 'contract_id')
    if (!isUuid(contractId)) throw new Error('Avtalet saknas. Ladda om sidan.')
    const agreement = await readSignedAgreement(scope.p_company_id, contractId)
    if (!agreement) throw new Error('Det signerade avtalets original finns inte i arkivet. Ladda upp det på kundkortet först.')
    await callSourceStatement('gridex_submit_own_source_statement_v1', { ...scope, p_contract_id: contractId, p_environment: text(form, 'environment'), p_statement: {
      kind: text(form, 'kind'), requestedMethod: text(form, 'requested_method') || null, startDate: text(form, 'start_date') || null, replacePrevious: text(form, 'replace_previous') === 'yes', agreementBase64: agreement.toString('base64') } })
    return 'Uppgiften är lämnad. En annan person ska nu granska den.'
  })
}

/** Platform administrator only: gives or takes away one review right for one member of the company. */
export async function setSourceReviewerAction(_: State, form: FormData): Promise<State> {
  try {
    const actor = await requirePlatformAdminActionAccess()
    const grant = text(form, 'grant') === 'yes'
    await callSourceStatement('gridex_set_source_reviewer_v1', { p_company_id: text(form, 'company_id'), p_actor_user_id: actor.userId, p_user_id: text(form, 'user_id'), p_permission: text(form, 'permission'), p_grant: grant, p_reason: text(form, 'reason') })
    revalidatePath('/admin/company-settings')
    return { ok: true, message: grant ? 'Granskaren är utsedd.' : 'Granskarens behörighet är borttagen.' }
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false, message: sourceStatementErrorText(error) }
  }
}
