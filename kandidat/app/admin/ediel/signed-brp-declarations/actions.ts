'use server'
// Registrera, granska och återkalla bolagets balansansvarig. Bolaget kommer från inloggningen,
// aldrig från formuläret. Databasen prövar behörigheten och att två olika personer medverkar.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import {
  COMPANY_BRP_MAX_BYTES, COMPANY_BRP_REVIEW_PERMISSIONS, COMPANY_BRP_WRITE_PERMISSIONS, CompanyBrpError,
  registerCompanyBrp, reviewCompanyBrp, revokeCompanyBrp, type CompanyBrpActor, type CompanyBrpRegistration,
} from '@/lib/ediel/production/brpRegister'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'

const PATH = '/admin/ediel/signed-brp-declarations'

async function actor(permissions: readonly string[]): Promise<CompanyBrpActor> {
  const access = await requireAdminActionAccess({ allOf: [...permissions] })
  const companyId = await requireOperationalCompanyId(access.userId)
  if (access.companyId !== companyId) throw new Error('Välj rätt bolag för åtgärden.')
  return { companyId, actorUserId: access.userId }
}
const text = (form: FormData, key: string) => { const value = form.get(key); return typeof value === 'string' ? value.trim() : '' }

/** Visar resultatet på sidan. redirect() kastar och ligger därför utanför try. */
async function finish(work: () => Promise<string>): Promise<never> {
  let query: string
  try {
    query = `ok=${await work()}`
  } catch (error) {
    if (!(error instanceof CompanyBrpError)) throw error
    query = `error=${error.code}`
  }
  revalidatePath(PATH)
  redirect(`${PATH}?${query}#balansansvariga`)
}

export async function registerCompanyBrpAction(form: FormData): Promise<void> {
  const own = await actor(COMPANY_BRP_WRITE_PERMISSIONS)
  const national = text(form, 'scope') === 'national'
  if ((national || form.has('expectedCompanyId')) &&
      (form.getAll('expectedCompanyId').length !== 1 || text(form, 'expectedCompanyId') !== own.companyId)) throw new Error('Välj rätt bolag för åtgärden.')
  await finish(async () => {
    const file = form.get('source')
    if (!(file instanceof File) || file.size < 1 || file.size > COMPANY_BRP_MAX_BYTES) throw new CompanyBrpError('company_brp_original_invalid')
    const areas = new Set<string>()
    for (const entry of form.getAll('gridAreaCode')) {
      if (typeof entry !== 'string') throw new CompanyBrpError('company_brp_registration_invalid')
      for (const code of entry.split(/\r?\n/).map(line => line.trim())) {
        if (code.length > 35) throw new CompanyBrpError('company_brp_registration_invalid')
        if (code) areas.add(code)
      }
    }
    if (form.getAll('scope').length > 1 || (form.has('scope') && !national && text(form,'scope') !== 'area') ||
        (national ? form.has('gridAreaCode') || form.has('dsoEdielId') : !areas.size) ||
        form.getAll('direction').length !== 1 || form.getAll('environment').length !== 1) {
      throw new CompanyBrpError('company_brp_registration_invalid')
    }
    const selected = text(form, 'direction')
    if (selected !== 'both' && selected !== 'consumption' && selected !== 'production') {
      throw new CompanyBrpError('company_brp_registration_invalid')
    }
    const directions: ('consumption' | 'production')[] = selected === 'both' ? ['consumption', 'production'] : [selected]
    const common = {
      environment: text(form, 'environment') as CompanyBrpRegistration['environment'],
      dsoEdielId: text(form, 'dsoEdielId'), brpEdielId: text(form, 'brpEdielId'),
      validFrom: text(form, 'validFrom'), validThrough: text(form, 'validThrough') || null,
      sourceReference: text(form, 'sourceReference'), sourceVersion: text(form, 'sourceVersion'),
      sourceMimeType: (file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : 'text/plain')) as CompanyBrpRegistration['sourceMimeType'],
      sourceBase64: Buffer.from(await file.arrayBuffer()).toString('base64'),
    }
    if (national) {
      if (selected !== 'both') throw new CompanyBrpError('company_brp_registration_invalid')
      return (await registerCompanyBrp(own, { ...common, gridAreaCode:null, dsoEdielId:null, direction:selected })).status
    }
    // Befintliga områdesuppgifter är undantag. Spara varje vald riktning för sig.
    let registered = false
    for (const gridAreaCode of areas) for (const direction of directions) {
      try {
        const result = await registerCompanyBrp(own, { ...common, gridAreaCode, direction })
        if (result.status === 'registered') registered = true
      } catch (error) {
        if (registered) throw new CompanyBrpError('company_brp_partial')
        throw error
      }
    }
    return registered ? 'registered' : 'existing'
  })
}

export async function reviewCompanyBrpAction(form: FormData): Promise<void> {
  const own = await actor(COMPANY_BRP_REVIEW_PERMISSIONS)
  await finish(async () => {
    const decision = text(form, 'decision')
    if (decision !== 'approve' && decision !== 'reject') throw new CompanyBrpError('company_brp_review_invalid')
    return (await reviewCompanyBrp(own, { registrationId: text(form, 'registrationId'), sourceSha256: text(form, 'sourceSha256'), decision, reason: text(form, 'reason') })).status
  })
}

export async function revokeCompanyBrpAction(form: FormData): Promise<void> {
  const own = await actor(COMPANY_BRP_WRITE_PERMISSIONS)
  await finish(async () => (await revokeCompanyBrp(own, { registrationId: text(form, 'registrationId'), reason: text(form, 'reason') })).status)
}
