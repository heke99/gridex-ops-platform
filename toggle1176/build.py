from pathlib import Path
import subprocess,difflib
rev='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
def read(path):
 global file,orig,x
 file=path
 orig=x=subprocess.check_output(['git','--no-lazy-fetch','-C','../save1048','show',rev+':'+file]).decode()
def sub(a,b):
 global x
 assert x.count(a)==1
 x=x.replace(a,b)
patch=''
def put(name):
 global patch
 Path(name).write_text(x)
 patch+=''.join(difflib.unified_diff(orig.splitlines(True),x.splitlines(True),'a/'+file,'b/'+file))
read('lib/ediel/config.ts')
sub('  route_profile_id: string\n  own_subaddress?', '  route_profile_id: string\n  managedDisableRef?: string\n  own_subaddress?')
sub('export async function getEdielRouteRuntimeByCommunicationRouteId(\n  communicationRouteId: string,\n  options?: { companyId?', 'export async function getEdielRouteRuntimeByCommunicationRouteId(\n  communicationRouteId: string,\n  options?: { forRouteEdit?: boolean; companyId?')
sub("      .select('id,company_id,communication_route_id,is_active,metadata,certificate_id,receiver_certificate_id,actor_setting_id,own_subaddress')","      .select('id,company_id,communication_route_id,is_active,metadata,certificate_id,receiver_certificate_id,actor_setting_id,own_subaddress,route_version')")
sub('    return withGridOwnerProtection(data as EdielRouteRuntimeRow, owner, options?.actorSettingId)', '''    const route = withGridOwnerProtection(data as EdielRouteRuntimeRow, owner, options?.actorSettingId)
    if (options?.forRouteEdit && route.environment === 'production' && route.message_family === 'PRODAT' &&
      route.grid_owner_id && route.is_enabled && owner.is_active === true && Number.isSafeInteger(owner.route_version) &&
      owner.route_version > 0 && (owner.metadata as Record<string, unknown> | null)?.platform_actor_route_id) {
      return { ...route, managedDisableRef: [scopedCompanyId, communicationRouteId, owner.id, owner.route_version].join(':') }
    }
    return route''')
put('config.ts')
read('app/admin/ediel/routes/legacy/page.tsx')
sub('getEdielRouteRuntimeByCommunicationRouteId(route.id, { companyId: route.company_id })','getEdielRouteRuntimeByCommunicationRouteId(route.id, { companyId: route.company_id, forRouteEdit: true })')
sub(' Ediel-profil aktiv\n </label>', ''' Ediel-profil aktiv
 </label>
 {runtime?.managedDisableRef && (
   <div>
     <input type="hidden" name="managedDisableRef" value={runtime.managedDisableRef} />
     <p>Avmarkera och spara för att stänga av enbart den här profilen. Andra ändringar sparas inte samtidigt.</p>
   </div>
 )}''')
put('page.tsx')
read('app/admin/ediel/routes/actions.ts')
sub('  isEnabled: boolean\n  messageFamily?', '  isEnabled: boolean\n  managedDisableRef?: string | null\n  messageFamily?')
sub("    isEnabled: boolValue(formData, 'isEnabled'),", """    isEnabled: boolValue(formData, 'isEnabled'),
    managedDisableRef: stringValue(formData, 'managedDisableRef'),""")
sub('  if (existing?.id) {\n    const update = supabase.from(\'ediel_route_profiles\').update(payload)', """  const managed = ownerChannel && current?.environment === 'production' && current.message_family === 'PRODAT' &&
    current.is_enabled && !!previous.platform_actor_route_id
  if (input.managedDisableRef || (!input.isEnabled && managed)) {
    if (!managed || !current || current.company_id !== input.companyId || current.communication_route_id !== input.communicationRouteId ||
        current.is_active !== true || !current.route_version || !Number.isSafeInteger(current.route_version) || current.route_version < 1 ||
        input.managedDisableRef !== [input.companyId, input.communicationRouteId, current.id, current.route_version].join(':')) {
      throw new Error('Profilen har ändrats. Ladda om sidan innan du fortsätter.')
    }
    if (!input.isEnabled) {
      if (input.environment !== current.environment || family !== current.message_family || input.allowUnencryptedProduction) {
        throw new Error('Stäng av profilen utan att ändra miljö, meddelandetyp eller krypteringskrav.')
      }
      // Avstängning får inte skriva tillbaka vydata som egna certifikat eller ändra kvittenskrav.
      const { data, error } = await supabase.from('ediel_route_profiles')
        .update({ is_enabled: false, updated_by: input.actorUserId, updated_at: payload.updated_at })
        .eq('company_id', input.companyId).eq('communication_route_id', input.communicationRouteId)
        .eq('id', current.id).eq('route_version', current.route_version).eq('is_enabled', true).eq('is_active', true)
        .eq('environment', 'production').eq('message_family', 'PRODAT').select('id').single()
      if (error) throw error
      if (data?.id !== current.id) throw new Error('Avstängningen kunde inte bekräftas. Kontrollera profilen igen.')
      return
    }
  }

  if (existing?.id) {
    const update = supabase.from('ediel_route_profiles').update(payload)""")
put('candidate.ts')
Path('proposal.patch').write_text(patch)
