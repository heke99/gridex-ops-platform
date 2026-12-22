'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'

import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { canonicalLegalModuleLabel, isCanonicalLegalModule } from '@/lib/legal/canonicalModules'
import { supabaseService } from '@/lib/supabase/service'
import {
  copyPublishedTemplatesToCompanies,
  listLegalTemplateCompanies,
  summarizeCopyResults,
} from '@/lib/legal/platformLegalTemplates'
import { legalTextErrorMessage } from '@/lib/legal/legalTextErrors'

const PAGE_PATH = '/admin/platform/legal-templates'

function text(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '').trim()
}

function redirectBack(params: { success?: string; error?: string }) {
  const key = params.success ? 'success' : 'error'
  const message = params.success ?? params.error ?? ''
  redirect(`${PAGE_PATH}?${key}=${encodeURIComponent(message)}`)
}

function isRedirectError(error: unknown) {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'digest' in error &&
      String((error as { digest?: unknown }).digest).startsWith('NEXT_REDIRECT'),
  )
}

function assertLegalType(value: string) {
  if (!isCanonicalLegalModule(value)) {
    throw new Error('Okänd avtalsdel.')
  }
}

const KNOWN_ERRORS = {
  legal_template_version_conflict: 'Versionen finns redan med en annan text. Ange ett nytt versionsnamn.',
  legal_template_version_not_reusable: 'Versionen är redan publicerad eller arkiverad. Ange ett nytt versionsnamn.',
  legal_template_version_not_publishable: 'Versionen kan inte publiceras. Bara ett utkast kan publiceras.',
  published_legal_template_is_immutable: 'En publicerad mall kan inte ändras. Publicera en ny version i stället.',
  only_unlocked_draft_template_can_be_updated: 'Bara utkast kan ändras.',
}

function errorMessage(error: unknown, fallback: string): string {
  return legalTextErrorMessage(error, { fallback, context: 'legal-templates', known: KNOWN_ERRORS })
}

/** The version as it is stored now. The message to the user is built on this, never on the request. */
async function readStoredTemplate(id: string) {
  const { data, error } = await supabaseService
    .from('canonical_legal_template_versions_v')
    .select('id,type,version,title,status')
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Mallen hittades inte.')
  return data as { id: string; type: string; version: string; title: string; status: string }
}

function publishedMessage(template: { type: string; version: string }): string {
  return `${canonicalLegalModuleLabel(template.type)}, version ${template.version}, är publicerad och låst. Kundernas erbjudanden får texten när de publiceras på nytt.`
}

export async function createPlatformLegalTemplateAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()

  try {
    const type = text(formData, 'type')
    const version = text(formData, 'version')
    const title = text(formData, 'title')
    const body = text(formData, 'body')
    const publishNow = text(formData, 'publish_now') === 'on'

    assertLegalType(type)
    if (!version) throw new Error('Ange version.')
    if (!title) throw new Error('Ange rubrik.')
    if (!body) throw new Error('Ange text.')

    const { data, error } = await supabaseService.rpc('gridex_create_legal_template_version', {
      p_module_key: type,
      p_version_label: version,
      p_title: title,
      p_body: body,
      p_publish: publishNow,
      p_actor_user_id: admin.userId,
    })
    if (error) throw error

    if (typeof data !== 'string') throw new Error('Mallen kunde inte bekräftas. Ladda om sidan och kontrollera listan.')
    const stored = await readStoredTemplate(data)
    if (stored.type !== type || stored.version !== version || stored.status !== (publishNow ? 'published' : 'draft')) {
      throw new Error('Den sparade versionen har inte det läge som begärdes. Ladda om sidan och kontrollera listan.')
    }

    revalidatePath(PAGE_PATH)
    redirectBack({ success: publishNow ? publishedMessage(stored) : `${canonicalLegalModuleLabel(type)}, version ${version}, är sparad som utkast.` })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack({ error: errorMessage(error, 'Mallen kunde inte skapas.') })
  }
}

export async function updateDraftPlatformLegalTemplateAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()

  try {
    const id = text(formData, 'id')
    const title = text(formData, 'title')
    const body = text(formData, 'body')
    if (!id) throw new Error('Mallen saknas. Ladda om sidan.')
    if (!title) throw new Error('Ange rubrik.')
    if (!body) throw new Error('Ange text.')

    const { data: existing, error: existingError } = await supabaseService
      .from('canonical_legal_template_versions_v')
      .select('id,type,version,status,metadata')
      .eq('id', id)
      .maybeSingle()
    if (existingError) throw existingError
    if (!existing) throw new Error('Mallen hittades inte.')
    if (existing.status !== 'draft') throw new Error('Bara utkast kan ändras.')

    const { error } = await supabaseService.rpc('gridex_update_draft_legal_template_version', {
      p_version_id: id,
      p_title: title,
      p_body: body,
      p_actor_user_id: admin.userId,
    })
    if (error) throw error

    revalidatePath(PAGE_PATH)
    redirectBack({ success: 'Utkastet är sparat.' })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack({ error: errorMessage(error, 'Utkastet kunde inte sparas.') })
  }
}

export async function publishPlatformLegalTemplateAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()

  try {
    const id = text(formData, 'id')
    if (!id) throw new Error('Mallen saknas. Ladda om sidan.')


    const { error } = await supabaseService.rpc('gridex_publish_legal_template_version', {
      p_version_id: id,
      p_actor_user_id: admin.userId,
    })
    if (error) throw error
    const stored = await readStoredTemplate(id)
    if (stored.status !== 'published') throw new Error('Mallen är inte publicerad. Ladda om sidan och försök igen.')

    revalidatePath(PAGE_PATH)
    redirectBack({ success: publishedMessage(stored) })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack({ error: errorMessage(error, 'Mallen kunde inte publiceras.') })
  }
}

export async function archivePlatformLegalTemplateAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()

  try {
    const id = text(formData, 'id')
    if (!id) throw new Error('Mallen saknas. Ladda om sidan.')

    const existing = await readStoredTemplate(id)
    if (existing.status === 'published') throw new Error('En publicerad mall kan inte ändras. Publicera en ny version i stället.')

    const { error } = await supabaseService.rpc('gridex_archive_draft_legal_template_version', {
      p_version_id: id,
      p_actor_user_id: admin.userId,
    })
    if (error) throw error

    revalidatePath(PAGE_PATH)
    redirectBack({ success: 'Utkastet är arkiverat.' })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack({ error: errorMessage(error, 'Mallen kunde inte arkiveras.') })
  }
}

export async function copyPublishedTemplatesToTenantsAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()

  try {
    const selectedCompanyIds = formData.getAll('company_ids').map((value) => String(value).trim()).filter(Boolean)
    const allCompanies = text(formData, 'all_companies') === 'on'

    let companyIds = selectedCompanyIds
    if (allCompanies) {
      const companies = await listLegalTemplateCompanies(500)
      companyIds = companies.map((company) => company.id)
    }

    if (companyIds.length === 0) throw new Error('Välj minst ett bolag eller alla bolag.')

    const results = await copyPublishedTemplatesToCompanies({
      companyIds,
      actorUserId: admin.userId,
      source: 'platform_legal_templates_validation_ui',
    })

    const { error: auditError } = await supabaseService.from('audit_logs').insert({
      company_id: null,
      actor_user_id: admin.userId,
      action: 'CANONICAL_LEGAL_TEMPLATES_VALIDATED_FOR_TENANTS',
      entity_type: 'legal_template_versions',
      entity_id: 'validation',
      new_values: {
        company_count: companyIds.length,
        results,
      },
    })
    if (auditError) throw auditError

    revalidatePath(PAGE_PATH)
    revalidatePath('/admin/platform/legal-readiness')
    redirectBack({ success: summarizeCopyResults(results) })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack({ error: errorMessage(error, 'Bolagens mallar kunde inte kontrolleras.') })
  }
}
