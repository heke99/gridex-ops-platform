'use strict'
// Offline evidence only. No imports and no SQL, lease renewal, pricing or writes.
// The "proof" collection does NOT exist today. Never synthesize it from message text.
// Even positive output is an input to further checks, never a draft or send authorization.
const id = s => typeof s === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s) && !/^0+-0+-0+-0+-0+$/.test(s)
const empty = xs => Array.isArray(xs) && xs.length === 0
const clear = xs => xs === undefined || empty(xs)
const stop = Object.freeze({ kind: 'hold', candidateIds: Object.freeze([]) })
function unique(rows, key, n) {
  if (!Array.isArray(rows) || rows.length !== n) return null
  const by = new Map()
  for (const row of rows) {
    const k = row?.[key]
    if (!id(k) || by.has(k)) return null
    by.set(k, row)
  }
  return by
}
function selection(x) {
 const run=x?.run, m=x?.metering, u=x?.underlays, p=x?.proof
 if (!run || !m || !u || !p || run.mode!=='internal' || run.provider!==null ||
     run.exportEnabled!==false || run.leaseValid!==true || run.periodOpen!==true ||
     run.authorized!==true || run.ready!==true || run.sharedErrors!==0 ||
     !id(run.companyId) || !id(run.runId) || typeof run.month!=='string' ||
     !/^\d{4}-(0[1-9]|1[0-2])$/.test(run.month) ||
     !['test','production'].includes(run.environment) ||
     p.companyId!==run.companyId || p.month!==run.month || p.runId!==run.runId ||
     p.environment!==run.environment || p.allPagesRead!==true || p.settingsUnchanged!==true ||
     p.productionBlocked!==0 || p.olderProductionBlocked!==0 || p.brpBlocked!==0 ||
     p.otherHolds!==0 || !empty(p.brpTaskFailures) ||
     m.companyId!==run.companyId || m.billingMonth!==run.month || u.billingMonth!==run.month ||
     u.scope?.customerId!==null || u.scope?.meteringPointId!==null ||
     m.requested!==0 || m.stopped!==0 || !clear(m.failedCustomerIds) || !clear(u.failedCustomerIds) ||
     !empty(u.priceTimelineReviewContractIds) || !clear(u.heldPoints) || u.lockedEstimateReconciliationReviewCount!==0 ||
     !Number.isSafeInteger(m.checked) || m.checked<2 || m.checked!==u.underlays ||
     !Number.isSafeInteger(m.review) || m.review<=0 || m.review>=m.checked ||
     m.complete!==m.checked-m.review || u.needsReview!==m.review || u.readyForPricing!==m.complete) return stop
 // Only the simple one-underlay/one-window case. A customer may have multiple points.
 const n=m.checked
 const decisions=unique(m.decisions,'meteringPointId',n)
 const results=unique(u.results,'underlayId',n)
 const points=unique(p.expected,'point',n)
 const facts=unique(p.current,'underlay',n)
 if (!decisions||!results||!points||!facts||!unique(p.current,'point',n)||
     !unique(p.expected,'period',n)||!unique(p.expected,'contract',n)) return stop
 const held=new Set(), ready=[]
 let missing=0
 for (const [underlay,f] of facts) {
   const d=decisions.get(f.point), b=results.get(underlay), expected=points.get(f.point)
   if (!d||!b||!expected || !id(f.customer) || d.customerId!==f.customer ||
       f.company!==run.companyId || expected.company!==run.companyId ||
       expected.run!==run.runId || f.run!==run.runId || f.month!==run.month ||
       expected.month!==run.month || expected.customer!==f.customer ||
       expected.contract!==f.contract || expected.period!==f.period ||
       expected.direction!=='consumption' || f.direction!=='consumption' ||
       f.allOtherChecksPassed!==true || f.snapshotCurrent!==true || f.intervalVerified!==true ||
       (run.environment==='production' && f.brpDaysCleared!==true) ||
       b.heldPoint!==undefined || b.historyNeed!==undefined || b.sourceTable!=='normalized_metering_values' ||
       d.dataRequestId!=null || d.error!=null || !Array.isArray(d.issueCodes) ||
       !Number.isSafeInteger(b.sourceRows) || b.sourceRows<0 || b.sourceRows!==f.count ||
       !Number.isSafeInteger(f.expectedCount) || f.expectedCount<=0 ||
       f.missing!==f.expectedCount-f.count) return stop
   if (d.decision==='REVIEW') {
     if (!d.issueCodes.length || new Set(d.issueCodes).size!==d.issueCodes.length ||
         !d.issueCodes.every(c=>c==='metering_gap'||c==='metering_values_missing') ||
         !Array.isArray(b.warnings)||!b.warnings.length || b.status!=='needs_review' ||
         f.gapOnly!==true || f.missing<=0 || f.reviewSaved!==true) return stop
     held.add(f.customer)
     missing++
   } else if (d.decision==='AUTO' && empty(d.issueCodes) && b.status==='ready_for_pricing' &&
              empty(b.warnings) && f.gapOnly===false && f.missing===0) {
     ready.push(f)
   } else return stop
 }
 if (missing!==m.review) return stop
 const ids=ready.filter(f=>!held.has(f.customer)).map(f=>f.underlay).sort()
 return !ids.length ? stop : Object.freeze({kind:'check_candidates_only', candidateIds:Object.freeze(ids)})
}
module.exports={selection}
