import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { API_MODULES } from '@/lib/integrations/apiModules'
import { API_MODULE_CAPABILITY_PREFIX } from '@/lib/integrations/apiModuleGate'
import { setCompanyApiModulesAction } from '@/app/admin/platform/api-clients/moduleActions'

/** Company-level API module switches. OPS works without any of them. */
export default async function CompanyApiModulesPanel({ companyId }: { companyId: string }) {
  await requirePlatformAdminAccess()
  const { data, error } = await supabaseService
    .from('company_capabilities')
    .select('capability_code')
    .eq('company_id', companyId)
    .eq('enabled', false)
    .like('capability_code', `${API_MODULE_CAPABILITY_PREFIX}%`)
  if (error) {
    return <p className="mt-4 text-sm text-rose-700">API-modulerna kunde inte läsas.</p>
  }
  const disabled = new Set((data ?? []).map((row) => String(row.capability_code).slice(API_MODULE_CAPABILITY_PREFIX.length)))

  return (
    <form action={setCompanyApiModulesAction} className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <input type="hidden" name="companyId" value={companyId} />
      <p className="text-sm font-black text-slate-900">API-moduler för företaget</p>
      <p className="mt-1 text-xs leading-5 text-slate-600">
        En avbockad modul svarar 403 på sina routes för alla företagets API-nycklar. OPS, fakturering och Ediel påverkas inte.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {API_MODULES.map((module) => (
          <label key={module.moduleKey} className="flex gap-2 text-xs">
            <input type="checkbox" name="enabledModules" value={module.moduleKey} defaultChecked={!disabled.has(module.moduleKey)} />
            <span>
              <strong>{module.label}</strong>
              <br />
              {module.description}
            </span>
          </label>
        ))}
      </div>
      <button className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-black text-emerald-800">
        Spara API-moduler
      </button>
    </form>
  )
}
