import type { AreaSource } from '@/lib/ediel/lastResort/caseModel'
import type { LastResortOptions } from '@/lib/ediel/lastResort/caseService'
import { lastResortStart } from '@/lib/ediel/rulebook/lastResort'
import { supabaseService } from '@/lib/supabase/service'
import { saveLastResortRoleAction } from '../actions'
import { field } from '../parts'

type Role = {
  id: string
  publicationId: string | null
  gridOwnerId: string
  gridAreas: string[]
  validFrom: string
  validUntil: string | null
  sourceReference: string
  mode: 'enabled' | 'disabled' | 'never'
  channel: 'written' | 'z26' | null
  mandateReference: string | null
  actorUserId: string
}

const labels = { enabled: 'På', disabled: 'Av', never: 'Bolaget har aldrig levererat här' }

function RoleForm({ role, publication, options }: {
  role?: Role; publication?: AreaSource; options: LastResortOptions
}) {
  const ownerId = role?.gridOwnerId ?? publication?.gridOwnerId
  const publicationId = role?.publicationId ?? publication?.id
  return (
    <form action={saveLastResortRoleAction} className="mt-3 grid gap-3 sm:grid-cols-2">
      {role && <input type="hidden" name="role_id" value={role.id} />}
      {ownerId ? <input type="hidden" name="grid_owner_id" value={ownerId} /> : (
        <label className={field.label}>Nätföretag
          <select required name="grid_owner_id" defaultValue="" className={field.control}>
            <option value="">Välj nätföretag</option>
            {options.gridOwners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
          </select>
        </label>
      )}
      {publicationId && <input type="hidden" name="publication_id" value={publicationId} />}
      <label className={field.label}>Nätområdes-id (F260), separera flera med komma
        <textarea required name="grid_areas" defaultValue={role?.gridAreas.join(', ')} className={field.control} />
      </label>
      <label className={field.label}>Gäller från
        <input required type="date" name="valid_from" min={lastResortStart} defaultValue={role?.validFrom} className={field.control} />
      </label>
      <label className={field.label}>Första dagen utan beslutet, om känd
        <input type="date" name="valid_until" min={lastResortStart} defaultValue={role?.validUntil ?? ''} className={field.control} />
      </label>
      <label className={field.wide}>Referens till beslutet eller bekräftelsen
        <input required name="source_reference" maxLength={500} defaultValue={role?.sourceReference} className={field.control} />
      </label>
      {publicationId ? <>
        <label className={field.label}>Roll för {options.company.name}
          <select required name="mode" defaultValue={role?.mode ?? 'disabled'} className={field.control}>
            <option value="disabled">Av</option>
            <option value="enabled">På</option>
          </select>
        </label>
        <label className={field.label}>Hur kommer anmälan från nätföretaget?
          <select name="channel" defaultValue={role?.channel ?? ''} className={field.control}>
            <option value="">Välj vid aktivering</option>
            <option value="written">Skriftligt</option>
            <option value="z26">Elektroniskt meddelande</option>
          </select>
        </label>
        <label className={field.wide}><input type="checkbox" name="confirmed_z26" value="yes" /> Nätföretaget och bolaget har kommit överens om elektronisk anmälan.</label>
        <label className={field.wide}>Vid ombud, ange var uppdraget ger rätt att hantera sistahandsleverans
          <input name="mandate_reference" maxLength={500} defaultValue={role?.mandateReference ?? ''} className={field.control} />
        </label>
      </> : <>
        <label className={field.label}>Beslut
          <select name="mode" defaultValue={role?.mode ?? 'never'} className={field.control}>
            <option value="never">Bekräfta att bolaget aldrig har levererat här</option>
            {role && <option value="disabled">Återta bekräftelsen</option>}
          </select>
        </label>
        <label className={field.wide}><input type="checkbox" name="confirmed_never" value="yes" /> Vid bekräftelse har bolaget styrkt att det aldrig levererat här. Att uppgifter saknas räcker inte.</label>
      </>}
      <button type="submit" className={field.submit}>Spara beslut</button>
    </form>
  )
}

export async function RolePanel({ options, canWrite, userId }: {
  options: LastResortOptions; canWrite: boolean; userId: string
}) {
  const { company } = options
  const { data, error } = await supabaseService.rpc('gridex_last_resort_roles_v1', {
    p_company_id:company.id, p_actor_user_id:userId, p_environment:company.environment,
  })
  if (error || !Array.isArray(data?.roles) || !Array.isArray(data?.publications)) {
    return <p role="alert">Det gick inte att läsa bolagets roll för sistahandsleverans.</p>
  }
  const { roles, publications } = data as {roles:Role[];publications:AreaSource[]}
  const publishers = new Map(publications.map(p => [p.id,p]))
  return (
    <section className="space-y-3 rounded border border-slate-300 p-4">
      <h2 className="text-lg font-semibold">Sistahandsroll · {company.name} · {company.environment === 'production' ? 'produktion' : 'test'}</h2>
      <p>Rollen är av från början och kan gälla tidigast 1 juli 2027. Registrera alla offentliggöranden, även när en annan leverantör har utsetts. Ett beslut om att stänga av rollen ändrar inte leveransskyldigheten.</p>
      {roles.map(role => {
        const source = role.publicationId ? publishers.get(role.publicationId) : null
        const owner = options.gridOwners.find(o => o.id === role.gridOwnerId)
        const actor = options.responsibles.find(u => u.id === role.actorUserId)
        return <article key={role.id} className="space-y-1 border-t pt-3 text-sm">
          <h3 className="font-semibold">{labels[role.mode]} · {owner?.name ?? role.gridOwnerId} · {role.gridAreas.join(', ')}</h3>
          <p>Från {role.validFrom}{role.validUntil ? ` fram till men inte med ${role.validUntil}` : ' tills vidare'} · Beslut av {actor?.name ?? role.actorUserId}</p>
          <p>Underlag {role.sourceReference}{source ? ` · ${source.supplierName}, ${source.areaCode}` : ''}</p>
          {role.channel && <p>Anmälan {role.channel === 'written' ? 'skriftligt' : 'elektroniskt enligt överenskommelse'}</p>}
          {canWrite && <details><summary>Ändra beslut</summary><RoleForm role={role} options={options} /></details>}
        </article>
      })}
      <h3 className="font-semibold">Granskade offentliggöranden</h3>
      {!publications.length && <p>Det finns inga granskade offentliggöranden.</p>}
      {publications.map(p => <details key={p.id} className="rounded border p-3 text-sm">
        <summary>{p.supplierName} · {p.areaCode} · {p.gridOwnerName} · från {p.validFrom}</summary>
        <p>Version {p.areaVersion} · Källa {p.sourceReference}</p>
        {canWrite && <RoleForm publication={p} options={options} />}
      </details>)}
      {canWrite && <details><summary>Registrera att bolaget aldrig har levererat i ett nätområde</summary>
        <RoleForm options={options} />
      </details>}
    </section>
  )
}
