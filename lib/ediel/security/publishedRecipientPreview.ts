import 'server-only'
import { z } from 'zod'
import { requireRecipientReviewer } from './recipientReviewer'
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
    inventory:z.enum(['existing','absent','inventory','route_mismatch','refresh','candidate','unchecked']),
    leaves:z.number().int().min(0).max(16),
  }),
])
const instant = z.number().int().positive().max(8_640_000_000_000_000)
const page = z.strictObject({
  companyId:id, planId:id, rootsDigest:digest.nullable(),
  hasPriorPublication:z.boolean(), startedAtMs:instant, finishedAtMs:instant,
  offset:z.number().int().nonnegative(), total:z.number().int().min(1).max(4096),
  rows:z.array(item).min(1).max(8),
})
// 79801 returns the requested recipient first, then every other recipient in
// the publication with the same actor. Usually there is only one row.
const single = page.omit({offset:true})
type Item = z.infer<typeof item>
type Header = Pick<z.infer<typeof page>,'planId'|'rootsDigest'|'total'|'hasPriorPublication'>
const held = {
  source:'Kontrollera elnätsrollen och PRODAT i den publicerade filen.',
  route:'Ingen entydig, verifierad PRODAT-väg för det här bolaget.',
  inventory:'Certifikatuppgifterna är ofullständiga, motstridiga eller spärrade.',
  route_mismatch:'Certifikatposten hör till en annan väg. Granska den tidigare vägen.',
  absent:'Inget aktuellt certifikat i aktörens inventering. Det styrker inte att certifikat saknas.',
  existing:'Certifikatet är redan kontrollerat och har ett kvitto.',
  unchecked:'Har certifikat men är inte kontrollerat än. Kör kontrollen.',
  refresh:'Sökadressen i certifikatposten saknas eller är gammal. Kör kontrollen, den slår upp adressen på nytt.',
  candidate:'Möjlig koppling. Katalog, certifikatkedja och spärrlista är inte kontrollerade.',
}
const flags = {
  previewOnly:true, lookupPerformed:false, registered:false, approved:false,
  sendAuthorized:false, certificateValidationPerformed:false,
} as const

async function admin(selectedCompany:string) {
  const who = await requireRecipientReviewer()
  if (who.isAdmin!==true || who.isPlatformAdmin!==true ||
      who.companyId!==selectedCompany) throw Error()
  return id.parse(who.userId)
}

function checkRow(row:Item,company:string,{planId,hasPriorPublication}:Header) {
  if (row.state==='selected' && (row.route.companyId!==company || row.route.planId!==planId ||
      (!hasPriorPublication && row.route.previousAddress!==null) ||
      (row.route.registration==='present')!==(row.inventory==='existing') ||
      (row.leaves>0)!==['candidate','refresh','unchecked'].includes(row.inventory))) throw Error()
}

// Classify all rows together before filtering inventory. Otherwise a
// held duplicate could silently remove the ambiguity of a second row.
function classify(company:string,planId:string,entries:readonly Item[]) {
  const batch:PublishedBatch = {companyId:company,planId,
    routes:entries.flatMap(row=>row.state==='selected'?[row.route]:[])}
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
    if (['candidate','refresh','unchecked'].includes(row.inventory)) candidates.add(receiverEdielId)
    return {receiverEdielId,addressChanged,reason:row.inventory,message:held[row.inventory],leaves:row.leaves}
  })
  return {batch,candidates,rows}
}

// Both list consumers classify the entire publication, including held duplicates.
// 79274 independently checks the live superadmin and company on each page.
async function inventory(companyId:string, expectedActor?:string) {
    const company = id.parse(companyId)
    const actor = await admin(company)
    if (expectedActor!==undefined && actor!==expectedActor) throw Error()
    let header:Header | undefined
    const entries:Item[] = []
    const pages:{firstRow:number;lastRow:number;startedAtMs:number;finishedAtMs:number}[] = []
    const identities = new Set<string>()
    do {
      if (header && await admin(company) !== actor) throw Error()
      const {data,error}: {data:unknown;error:unknown} = await supabaseService.rpc(
        'ediel_registry_recipient_preview_v1',
        {p_actor_user_id:actor,p_company_id:company,p_plan_id:header?.planId ?? null,p_offset:entries.length},
      )
      if (error) throw Error()
      const scope = page.parse(data)
      const {planId,rootsDigest,offset,total,rows,hasPriorPublication,startedAtMs,finishedAtMs} = scope
      header ??= {planId,rootsDigest,total,hasPriorPublication}
      if (startedAtMs>finishedAtMs || startedAtMs<(pages.at(-1)?.finishedAtMs??0) ||
          hasPriorPublication!==header.hasPriorPublication) throw Error()
      pages.push({firstRow:offset+1,lastRow:offset+rows.length,startedAtMs,finishedAtMs})
      if (company!==scope.companyId || offset!==entries.length || total!==header.total ||
          planId!==header.planId || rootsDigest!==header.rootsDigest || rows.length!==Math.min(8,total-offset)) throw Error()
      for (const row of rows) {
        const eid = row.state==='held' ? row.receiverEdielId : row.route.receiverEdielId
        if (eid!==null) {
          if (identities.has(eid)) throw Error()
          identities.add(eid)
        }
        checkRow(row,company,header)
        entries.push(row)
      }
    } while (entries.length<header.total)
    if (await admin(company)!==actor) throw Error()
    const {batch,candidates,rows} = classify(company,header.planId,entries)
    // Only counts leave the server. No first-party or shared address
    // establishes identity. Even an active CA decision is not a PKIX result.
    const groups = planPublishedLookups(batch).map(g=>g.filter(r=>candidates.has(r.receiverEdielId))).filter(g=>g.length)
    if (groups.flat().length!==candidates.size) throw Error()
    const report = {...flags,status:'inventory_only',total:rows.length,hasIssuerDecision:header.rootsDigest!==null,
      hasPriorPublication:header.hasPriorPublication, pages,
      observation:'per_page',
      notice:'Varje sida visar uppgifterna vid sin egen läsning. Uppgifterna kan ha ändrats mellan sidorna.',
      possible:candidates.size,addressGroups:groups.length,rows} as const
    return {report,header,batch,candidates}
}

// Private input for a server-side comparison only. Never return this object
// to an action or a page. An issuer decision does not replace a fresh PKIX check.
type Selection={batch:PublishedBatch;rootsDigest:string}
// null means a complete, authorized inventory with no eligible new rows.
// Missing roots and failed or partial reads must never produce that result.
export async function readPublishedSelection(actorUserId:string,companyId:string):Promise<Selection|null> {
  try {
    const {header,batch,candidates} = await inventory(companyId,id.parse(actorUserId))
    if (header.rootsDigest===null) throw Error()
    if (!candidates.size) return null
    const routes = batch.routes.filter(row=>candidates.has(row.receiverEdielId))
    return {batch:{...batch,routes},rootsDigest:header.rootsDigest}
  } catch {
    throw Error('registry_recipient_batch_unavailable')
  }
}

export async function load(actorUserId:string,companyId:string):Promise<Selection> {
  const selected=await readPublishedSelection(actorUserId,companyId)
  if (!selected) throw Error('registry_recipient_batch_unavailable')
  return selected
}

/** One recipient, freshly checked. The same private selection as load(), for a
 * step that already names its recipient. 79801 repeats the superadmin, company,
 * publication and route checks and includes every recipient that could make this
 * one ambiguous. The registration in SQL remains the final check. */
export async function loadPublishedRecipient(actorUserId:string,companyId:string,receiverEdielId:string,
  explain?:(reason:string)=>void):Promise<Selection> {
  try {
    const actor = id.parse(actorUserId), company = id.parse(companyId), wanted = receiver.parse(receiverEdielId)
    if (await admin(company)!==actor) throw Error()
    const {data,error}: {data:unknown;error:unknown} = await supabaseService.rpc('ediel_registry_recipient_row_v1',
      {p_actor_user_id:actor,p_company_id:company,p_receiver:wanted})
    if (error) throw Error()
    const scope = single.parse(data)
    const {rows,rootsDigest,planId} = scope
    const ids = rows.map(row=>row.state==='held'?row.receiverEdielId:row.route.receiverEdielId)
    if (scope.companyId!==company || rootsDigest===null || scope.startedAtMs>scope.finishedAtMs ||
        rows.length>scope.total || ids[0]!==wanted || new Set(ids).size!==ids.length) throw Error()
    for (const row of rows) checkRow(row,company,scope)
    if (await admin(company)!==actor) throw Error()
    const {batch,candidates,rows:judged} = classify(company,planId,rows)
    if (!candidates.has(wanted)) {
      explain?.(judged[0].reason)
      throw Error()
    }
    return {batch:{...batch,routes:batch.routes.filter(row=>row.receiverEdielId===wanted)},rootsDigest}
  } catch {
    throw Error('registry_recipient_batch_unavailable')
  }
}

// The UI only receives counts and redacted labels, never addresses or proofs.
export async function previewPublishedRecipients(companyId:string) {
  try {
    return (await inventory(companyId)).report
  } catch {
    // Includes interrupted paging or lost permissions. Never return partial
    // totals, PostgREST errors, malformed input or internal identifiers.
    return {...flags,status:'unavailable',message:'Underlaget kunde inte kontrolleras. Inga uppslag har gjorts.'} as const
  }
}
