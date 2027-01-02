import { adminProblem } from '@/lib/admin/adminProblem'
import 'server-only'
import { readListRows } from '@/lib/db/readListRows'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const instant = z.iso.datetime({ offset:true })
const entry = z.object({
  siteId:z.uuid(), permissionId:z.uuid(), facilityId:z.string().min(1),
  lockedFrom:instant, endAt:instant.nullable(), reason:z.string(),
})
const listing = z.object({ items:z.array(entry), nextSiteId:z.uuid().nullable() })
const details = entry.extend({
  earliestErasureDay:z.iso.date().nullable(),
  rows:z.array(z.object({
    start:instant, end:instant, kwh:z.string().regex(/^-?\d+(?:\.\d+)?$/),
    direction:z.enum(['consumption','production','net_consumption','net_production']),
    revisionStatus:z.enum(['current','replaced','superseded','void']),
  })),
})

export type ArchiveList = z.infer<typeof listing>
export type ArchiveRead = z.infer<typeof details> & {from:string; to:string}
export type Reply<T> = {ok:true; data:T} | {ok:false; error:string}
export const denied = {ok:false,error:'Du har inte åtkomst till arkivet i det valda bolaget.'} as const
export const unavailable = () => ({ok:false,error:adminProblem('GX-ARCHIVE-READ','Arkivet kunde inte läsas.')} as const)

// Loggen skrivs i samma transaktion som läsningen. Inga råa fel eller extra kolumner lämnas till webbläsaren.
export async function archiveList(companyId:string, after:string|null):Promise<Reply<ArchiveList>> {
  try {
    const client = await createSupabaseServerClient()
    const { data,error } = await client.rpc('gridex_list_metering_archive_v1', {
      p_company_id:companyId, p_after_site_id:after,
    })
    if (error) return error.message === 'metering_archive_forbidden' ? denied : unavailable()
    if (data?.companyId !== companyId) return unavailable()
    const items = readListRows('metering_archive_sites', data.items, entry)
    return {ok:true, data:listing.parse({items, nextSiteId:data.nextSiteId})}
  } catch { return unavailable() }
}

export async function archiveRead(companyId:string, form:FormData):Promise<Reply<ArchiveRead>> {
  const request = z.object({
    target:z.string().transform(text => text.split(':')).pipe(z.tuple([z.uuid(),z.uuid()])),
    from:z.iso.date(), to:z.iso.date(),
    basis:z.string().max(240).regex(/^[^\p{Cc}]*$/u).trim().regex(/\p{L}/u)
      .refine(text => !/(?:w\s*h|watt|\d\s*[.,]\s*\d)/i.test(text)),
  }).safeParse({target:form.get('target'),from:form.get('from'),to:form.get('to'),basis:form.get('basis')})
  const invalid = {ok:false,error:'Välj ett tillstånd, kontrollera datumen och ange en grund utan mätvärden.'} as const
  if (!request.success || request.data.from > request.data.to) return invalid
  const { target:[site,permission],from,to,basis } = request.data
  try {
    const client = await createSupabaseServerClient()
    const { data,error } = await client.rpc('gridex_read_metering_archive_v1', {
      p_company_id:companyId, p_permission_id:permission, p_site_id:site, p_from:from, p_to:to, p_basis:basis,
    })
    if (error) {
      switch (error.message) {
        case 'metering_archive_forbidden': return denied
        case 'metering_archive_request_invalid': return invalid
        case 'metering_archive_period_too_large': return {ok:false,error:'För många mätvärden. Välj en kortare period.'}
        default: return unavailable()
      }
    }
    if (data?.companyId !== companyId) return unavailable()
    const result = details.parse(data)
    if (result.siteId !== site || result.permissionId !== permission) return unavailable()
    return {ok:true,data:{...result,from,to}}
  } catch { return unavailable() }
}
