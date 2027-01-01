'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'

import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { isCanonicalLegalModule } from '@/lib/legal/canonicalModules'
import { supabaseService } from '@/lib/supabase/service'
import {
  copyPublishedTemplatesToCompanies,
  listLegalTemplateCompanies,
  summarizeCopyResults,
} from '@/lib/legal/platformLegalTemplates'

const PAGE_PATH = '/admin/platform/legal-templates'

const AUDIT_FAILED = 'Ändringen sparades men kunde inte loggas. Ladda om sidan och meddela driftansvarig.'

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
    throw new Error('Okänd malltyp.')
  }
}

type TemplateVersion = { id: string; type: string; version: string; title: string; status: string; metadata: unknown }

/** The master templates belong to the platform, not to a company. */
function readTemplateVersion(id: string, columns: string) {
  return supabaseService.from('canonical_legal_template_versions_v').select(columns).eq('id', id).maybeSingle<TemplateVersion>()
}

async function auditPlatformLegalTemplate(input: {
  actorUserId: string
  action: string
  entityId?: string | null
  metadata?: Record<string, unknown>
}) {
  const { error } = await supabaseService
    .from('audit_logs')
    .insert({
      company_id: null,
      actor_user_id: input.actorUserId,
      action: input.action,
      entity_type: 'legal_template_versions',
      entity_id: input.entityId ?? null,
      new_values: input.metadata ?? {},
    })
  if (error) throw new Error(AUDIT_FAILED)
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
    if (!title) throw new Error('Ange en rubrik.')
    if (!body) throw new Error('Fyll i malltexten.')

    const { data, error } = await supabaseService.rpc('gridex_create_legal_template_version', {
      p_module_key: type,
      p_version_label: version,
      p_title: title,
      p_body: body,
      p_publish: publishNow,
      p_actor_user_id: admin.userId,
    })
    if (error) throw error

    const id = typeof data === 'string' ? data : null
    if (!id) throw new Error('Det gick inte att läsa den sparade versionen.')
    const saved = await readTemplateVersion(id, 'status')
    if (saved.error) throw saved.error
    const published = saved.data?.status === 'published'
    await auditPlatformLegalTemplate({
      actorUserId: admin.userId,
      action: published ? 'CANONICAL_LEGAL_TEMPLATE_CREATED_AND_PUBLISHED' : 'CANONICAL_LEGAL_TEMPLATE_CREATED',
      entityId: id,
      metadata: { type, version, title, publishNow, status: saved.data?.status ?? null },
    })

    revalidatePath(PAGE_PATH)
    redirectBack({ ...(published ? { success: 'Mallen har skapats och publicerats.' }
      : publishNow ? { error: 'Texten sparades men har inte publicerats. Kontrollera versionen i listan.' } : { success: 'Mallen har sparats som utkast.' }) })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack({ error: error instanceof Error ? error.message : 'Det gick inte att skapa mallen.' })
  }
}

export async function updateDraftPlatformLegalTemplateAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()

  try {
    const id = text(formData, 'id')
    const title = text(formData, 'title')
    const body = text(formData, 'body')
    if (!id) throw new Error('Välj en mall.')
    if (!title) throw new Error('Ange en rubrik.')
    if (!body) throw new Error('Fyll i malltexten.')

    const { data: existing, error: existingError } = await readTemplateVersion(id, 'id,type,version,status,metadata')
    if (existingError) throw existingError
    if (!existing) throw new Error('Mallen hittades inte.')
    if (existing.status !== 'draft') throw new Error('Du kan bara ändra olåsta utkast.')

    const { error } = await supabaseService.rpc('gridex_update_draft_legal_template_version', {
      p_version_id: id,
      p_title: title,
      p_body: body,
      p_actor_user_id: admin.userId,
    })
    if (error) throw error

    await auditPlatformLegalTemplate({
      actorUserId: admin.userId,
      action: 'CANONICAL_LEGAL_TEMPLATE_DRAFT_UPDATED',
      entityId: id,
      metadata: { type: existing.type, version: existing.version },
    })

    revalidatePath(PAGE_PATH)
    redirectBack({ success: 'Utkastet har uppdaterats.' })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack({ error: error instanceof Error ? error.message : 'Det gick inte att uppdatera utkastet.' })
  }
}

export async function publishPlatformLegalTemplateAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()

  try {
    const id = text(formData, 'id')
    if (!id) throw new Error('Välj en mall.')

    const { data: existing, error: existingError } = await readTemplateVersion(id, 'id,type,version,title,status')
    if (existingError) throw existingError
    if (!existing) throw new Error('Mallen hittades inte.')

    const { error } = await supabaseService.rpc('gridex_publish_legal_template_version', {
      p_version_id: id,
      p_actor_user_id: admin.userId,
    })
    if (error) throw error

    await auditPlatformLegalTemplate({
      actorUserId: admin.userId,
      action: 'CANONICAL_LEGAL_TEMPLATE_PUBLISHED',
      entityId: id,
      metadata: existing as Record<string, unknown>,
    })

    revalidatePath(PAGE_PATH)
    redirectBack({ success: 'Mallen har publicerats och låsts.' })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack({ error: error instanceof Error ? error.message : 'Det gick inte att publicera mallen.' })
  }
}

export async function archivePlatformLegalTemplateAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()

  try {
    const id = text(formData, 'id')
    if (!id) throw new Error('Välj en mall.')

    const { data: existing, error: existingError } = await readTemplateVersion(id, 'id,type,version,title,status')
    if (existingError) throw existingError
    if (!existing) throw new Error('Mallen hittades inte.')
    if (existing.status === 'published') throw new Error('En publicerad mall är låst. Publicera en ny version i stället.')

    const { error } = await supabaseService.rpc('gridex_archive_draft_legal_template_version', {
      p_version_id: id,
    })
    if (error) throw error

    await auditPlatformLegalTemplate({
      actorUserId: admin.userId,
      action: 'CANONICAL_LEGAL_TEMPLATE_DRAFT_ARCHIVED',
      entityId: id,
      metadata: existing as Record<string, unknown>,
    })

    revalidatePath(PAGE_PATH)
    redirectBack({ success: 'Utkastet har arkiverats.' })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack({ error: error instanceof Error ? error.message : 'Det gick inte att arkivera mallen.' })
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

    if (companyIds.length === 0) throw new Error('Välj minst ett bolag eller markera alla.')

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
      entity_id: 'system',
      new_values: {
        company_count: companyIds.length,
        results,
      },
    })
    if (auditError) throw new Error(AUDIT_FAILED)

    revalidatePath(PAGE_PATH)
    revalidatePath('/admin/platform/legal-readiness')
    redirectBack({ success: summarizeCopyResults(results) })
  } catch (error) {
    if (isRedirectError(error)) throw error
    redirectBack({ error: error instanceof Error ? error.message : 'Det gick inte att kontrollera bolagens mallar.' })
  }
}
