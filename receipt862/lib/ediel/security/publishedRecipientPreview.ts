import 'server-only'
import { z } from 'zod'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { planPublishedLookups, reportPublishedLookups, type PublishedBatch } from './publishedRecipientBatch'

// This is a private read model. It must not import the lookup runner, CA/CRL
// readers or registration clients. No scheduled jobs, URL handlers or actions.
const id = z.string().uuid().refine(value => value === value.toLowerCase())
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const receiver = z.string().regex(/^[0-9]{5}$/)
const route = z.strictObject({
  companyId:id, planId:id, actorId:id, ownerId:id, routeId:id,
  receiverEdielId:receiver, wire:digest, environment:z.literal('production'),
  market:z.literal('EL'), role:z.literal('Netowner'), family:z.literal('PRODAT'),
  source:z.literal('verified'), registration:z.enum(['present','absent']),
  address:z.string().min(1).max(320).refine(v => v === v.toLowerCase()),
  subaddress:z.string().nullable(), previousAddress:z.string().min(1).nullable(),
})
const item = z.discriminatedUnion('state',[
  z.strictObject({state:z.literal('held'),receiverEdielId:receiver.nullable(),reason:z.enum(['source','route'])}),
  z.strictObject({
    state:z.literal('selected'),route,
    inventory:z.enum(['existing','absent','inventory','route_mismatch','refresh','candidate']),
    leaves:z.number().int().min(0).max(16),
  }),
])
const page = z.strictObject({
  companyId:id, planId:id, rootsDigest:digest.nullable(),
  offset:z.number().int().nonnegative(), total:z.number().int().min(1).max(4096),
  rows:z.array(item).min(1).max(8),
})
type Item = z.infer<typeof item>
const held = {
  source:'Kontrollera elnätsrollen och PRODAT i den publicerade filen.',
  route:'Ingen entydig, verifierad PRODAT-väg för det här bolaget.',
  inventory:'Certifikatuppgifterna är ofullständiga, motstridiga eller spärrade.',
  route_mismatch:'Certifikatposten hör till en annan väg. Granska den tidigare vägen.',
  absent:'Inget aktuellt certifikat i aktörens inventering. Det styrker inte att certifikat saknas.',
  existing:'Befintlig registrering måste kontrolleras separat.',
  refresh:'Egen uppslagsadress saknas. Kräver en ny katalogkontroll.',
  candidate:'Möjlig koppling. Katalog, certifikatkedja och spärrlista är inte kontrollerade.',
}
const flags = {
  previewOnly:true, lookupPerformed:false, registered:false, approved:false,
  sendAuthorized:false, certificateValidationPerformed:false,
} as const

async function admin() {
  const who = await requirePlatformAdminActionAccess()
  if (!who.isAdmin || !who.isPlatformAdmin) throw Error()
  return id.parse(who.userId)
}

// The only callable operation returns a redacted report. It deliberately
// cannot supply a PublishedBatch, an address or a lookup token to any caller.
export async function previewPublishedRecipients(companyId:string) {
  try {
    const actor = await admin()
    const company = id.parse(companyId)
    let header:Pick<z.infer<typeof page>,'planId'|'rootsDigest'|'total'> | undefined
    const entries:Item[] = []
    const identities = new Set<string>()
    do {
      if (header && await admin() !== actor) throw Error()
      const {data,error}: {data:unknown;error:unknown} = await supabaseService.rpc(
        'ediel_registry_recipient_preview_v1',
        {p_actor_user_id:actor,p_company_id:company,p_plan_id:header?.planId ?? null,p_offset:entries.length},
      )
      if (error) throw Error()
      const scope = page.parse(data)
      const {planId,rootsDigest,offset,total,rows} = scope
      header ??= {planId,rootsDigest,total}
      if (company!==scope.companyId || offset!==entries.length || total!==header.total ||
          planId!==header.planId || rootsDigest!==header.rootsDigest || rows.length!==Math.min(8,total-offset)) throw Error()
      for (const row of rows) {
        const eid = row.state==='held' ? row.receiverEdielId : row.route.receiverEdielId
        if (eid!==null) {
          if (identities.has(eid)) throw Error()
          identities.add(eid)
        }
        if (row.state==='selected' && (row.route.companyId!==company || row.route.planId!==planId ||
            (row.route.registration==='present')!==(row.inventory==='existing') ||
            (row.leaves>0)!==['candidate','refresh'].includes(row.inventory))) throw Error()
        entries.push(row)
      }
    } while (entries.length<header.total)
    if (await admin()!==actor) throw Error()
    const batch:PublishedBatch = {companyId:company,planId:header.planId,
      routes:entries.flatMap(row=>row.state==='selected'?[row.route]:[])}
    // Classify all routes together before filtering inventory. Otherwise a
    // held duplicate could silently remove the ambiguity of a second row.
    const all = reportPublishedLookups(batch,[],Date.now())
    const checks = new Map(all.rows.map(r=>[r.receiverEdielId,r]))
    const candidates = new Set<string>()
    const rows = entries.map(row=>{
      if (row.state==='held') {
        return {receiverEdielId:row.receiverEdielId,reason:row.reason,message:held[row.reason],addressChanged:null,leaves:0}
      }
      const {receiverEdielId,previousAddress} = row.route
      const check = checks.get(receiverEdielId)
      if (!check || check.status!=='held' || !check.reason) throw Error()
      const addressChanged = previousAddress===null ? null : check.addressChanged
      if (check.reason!=='pending') {
        return {receiverEdielId,addressChanged,reason:check.reason,message:check.message,leaves:0}
      }
      if (row.inventory==='candidate' || row.inventory==='refresh') candidates.add(receiverEdielId)
      return {receiverEdielId,addressChanged,reason:row.inventory,message:held[row.inventory],leaves:row.leaves}
    })
    // Only counts leave the server. No first-party or shared address
    // establishes identity. Even an active CA decision is not a PKIX result.
    const groups = planPublishedLookups(batch).map(g=>g.filter(r=>candidates.has(r.receiverEdielId))).filter(g=>g.length)
    if (groups.flat().length!==candidates.size) throw Error()
    return {...flags,status:'inventory_only',total:rows.length,hasIssuerDecision:header.rootsDigest!==null,
      possible:candidates.size,addressGroups:groups.length,rows} as const
  } catch {
    // Includes interrupted paging or lost permissions. Never return partial
    // totals, PostgREST errors, malformed input or internal identifiers.
    return {...flags,status:'unavailable',message:'Underlaget kunde inte kontrolleras. Inga uppslag har gjorts.'} as const
  }
}
