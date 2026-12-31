import 'server-only'
import { isDeepStrictEqual } from 'node:util'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { lookupPublishedRecipientDirectory } from './expisoftCertificateDirectory'
import { comparePublishedRecipientLookup, type CandidateObservation } from './publishedRecipientComparison'
import type { DirectoryObservation } from './publishedRecipientLookup'
import { planPublishedLookups, reportPublishedLookups, type PublishedBatch, type Observation } from './publishedRecipientBatch'

async function reviewer() {
  const who=await requirePlatformAdminActionAccess()
  if(!who.isAdmin||!who.isPlatformAdmin||!who.userId) throw Error('registry_reviewer_required')
  return who.userId
}

const stop=(request:Observation['request']):Observation=>({request,
  lookup:{status:'held',reason:'source_changed',approved:false,registered:false,sendAuthorized:false}})

/** Server-only invocation for a batch already loaded from a single approved
 * publication. Never pass a browser body. Only the TR.15 claim and completion
 * are persistent. Candidate projections roll back, registration is separate. */
export async function reviewPublishedRecipientBatch(source:PublishedBatch) {
  const batch=structuredClone(source)
  const actor=await reviewer()
  const current=async()=>{
    if(await reviewer()!==actor) throw Error('registry_reviewer_changed')
  }
  const checks:Observation[]=[]
  for(const group of planPublishedLookups(batch)) {
    for(const request of group) {
      await current()
      const seen:{directory?:DirectoryObservation;inventory?:CandidateObservation}={}
      const lookup=await lookupPublishedRecipientDirectory(request,value=>{seen.directory=value})
      await current()
      const directory=seen.directory
      if(lookup.status!=='logged'||!directory) {
        checks.push({request,lookup})
        continue
      }
      const comparison=await comparePublishedRecipientLookup(actor,{...request,family:'PRODAT'},{phase:'binding'},
        value=>{seen.inventory=value})
      const inventory=seen.inventory
      if(!inventory||comparison.status!=='compared') {
        checks.push({request,lookup})
        continue
      }
      if(!isDeepStrictEqual(directory.scope,inventory.scope)) {
        checks.push(stop(request))
        continue
      }
      checks.push({request,lookup,evidence:{
        scope:inventory.scope,leaves:inventory.leaves,comparison,checkedAtMs:Date.now(),
        searchedAtMs:directory.searchedAtMs,directoryFingerprints:directory.directoryFingerprints,
      }})
    }
  }
  await current()
  // Do not return actor IDs, actual addresses, fingerprints, PEM, claim IDs
  // or evidence hashes. Registration must always repeat the source checks.
  return reportPublishedLookups(batch,checks,Date.now())
}
