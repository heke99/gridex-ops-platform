import {isDeepStrictEqual} from 'node:util'
import {createHash} from 'node:crypto'
import {checkInitialMissingValuesReview, confirmInitialMissingValuesReview, type ReviewRow} from './replyRecord'
import {lockedSeriesMatches,previewMissingValues,reconcileMissingValues,type ReconciliationInput} from './reconciliation'

type Db=Parameters<typeof confirmInitialMissingValuesReview>[0]
type Tx=Parameters<Parameters<typeof confirmInitialMissingValuesReview>[2]>[0]
type Viewer=Parameters<typeof confirmInitialMissingValuesReview>[2]
type Ref={companyId:string;inboundId:string}
type Source={rawSha256:string; ordinal:number; rows:ReviewRow[]; reviewDigest:string}
type Original={subject:string;from:string;receivedAt:string;text:string}
type Display = { companyName:string; original:Original; rawSha256:string
  details:readonly {row:ReviewRow;customerName:string;gridOwnerName:string}[] }
export type SeriesReviewPort={
  // These callbacks must read locked server sources on the same connection. No form data.
  currentSuperadmin(tx:Tx,companyId:string):Promise<string|null>
  authorize:Viewer
  // Only stripped, verified plain text covering the exact original for all selected points.
  // This includes rechecking each current mandate and the mail source before disclosure.
  display(tx:Tx,ref:Ref,rows:readonly ReviewRow[]):Promise<Display|null>
  source(tx:Tx,ref:Ref,row:ReviewRow):Promise<ReconciliationInput>
  // The original must have been displayed through an authenticated, safe, read-only view.
  hasViewed(tx:Tx,ref:Ref,actor:string,digest:string):Promise<boolean>
}
function requireValid(value:unknown): asserts value {
  if(!value)throw Error('missing_values_review_stale')
}

async function displayedOriginal(tx:Tx, ref:Ref, port:SeriesReviewPort){
  const actor=await port.currentSuperadmin(tx,ref.companyId)
  requireValid(actor)
  const {rows}=await tx.query<Source>(`select r.source_digest as "rawSha256", r.initial_rows as "rows",
    r.answer_ordinal as ordinal, r.review_digest as "reviewDigest"
    from gridex_missing_values.receipt r
    join gridex_missing_values.review h on h.inbound_id=r.inbound_id and h.reason=r.reason
    where r.inbound_id=$1 and r.company_id=$2 and r.environment='production' and r.decision='manual'
      and r.reason='initial_review' and r.answer_ordinal>0
      and not exists(select from gridex_missing_values.rejected_initial_review x where x.inbound_id=r.inbound_id)
      and not exists(select from gridex_missing_values.verified_answer v where v.inbound_id=r.inbound_id)
    for update of r,h`,[ref.inboundId,ref.companyId])
  requireValid(rows.length===1 && rows[0].rows.length)
  const original=rows[0]
  const reviewer=await checkInitialMissingValuesReview(tx,{...ref,rows:original.rows,rawSha256:original.rawSha256},port.authorize)
  requireValid(reviewer===actor)
  const copy=await port.display(tx,ref,original.rows)
  requireValid(copy && copy.rawSha256===original.rawSha256 && copy.details.length===original.rows.length &&
    copy.original.text.trim() && copy.original.from.trim() && copy.companyName.trim() &&
    Number.isFinite(Date.parse(copy.original.receivedAt)) &&
    copy.details.every((x,i)=>x.customerName.trim() && x.gridOwnerName.trim() && isDeepStrictEqual(x.row,original.rows[i])))
  return {actor,original,copy}
}

async function current(tx:Tx,ref:Ref,port:SeriesReviewPort) {
  const {actor,original,copy}=await displayedOriginal(tx,ref,port)
  const series=[]
  for(const row of original.rows){
    const data=await port.source(tx,ref,row)
    const {email,request:q}=data
    requireValid(email && email.inboundId===ref.inboundId && email.productionReplyOrdinal===original.ordinal &&
      email.messageSha256===original.rawSha256 && !email.review && q.companyId===ref.companyId &&
      q.environment==='production' && q.questionId===row.questionId && q.caseNumber===row.caseNumber &&
      q.facilityId===row.facilityId && q.gridOwnerId===row.gridOwnerId && q.customerId===row.customerId &&
      q.periodStart===row.periodStart && q.periodEnd===row.periodEnd)
    requireValid(await lockedSeriesMatches(tx,q))
    // The receipt keeps its original hold even if replies 1–20 were cleared later.
    const held={...data,email:{...email,initialReviewRequired:true}}
    const view=previewMissingValues(held)
    requireValid(view)
    series.push({row,data:held,view})
  }
  const digest=createHash('sha256').update(JSON.stringify([ref.companyId,ref.inboundId,original.rawSha256,
    original.reviewDigest,original.ordinal,actor,copy.companyName,copy.original,
    copy.details.map(x=>[x.gridOwnerName,x.customerName]),series.map(s=>[s.row,s.view.seriesSha256,s.data.ediel])])).digest('hex')
  return {actor,digest,original,series,copy}
}

export async function showInitialReply(db:Db,ref:Ref,port:SeriesReviewPort){
  return db.transaction(async tx=>{
    const {series,digest,actor,original,copy}=await current(tx,ref,port)
    requireValid(await port.currentSuperadmin(tx,ref.companyId)===actor)
    const matches=series.map(({row:r})=>({row:r.row,questionId:r.questionId,customerId:r.customerId,
      gridOwnerId:r.gridOwnerId,companyId:ref.companyId}))
    const decision={status:'manual' as const,reason:'initial_review' as const,unlinked:[],matches}
    return {digest,ordinal:original.ordinal,companyName:copy.companyName,original:copy.original,decision,
      rows:series.map(({row,view},i)=>({...row,values:view.values,
        customerName:copy.details[i].customerName,gridOwnerName:copy.details[i].gridOwnerName}))}
  })
}

// Approval is a review of this exact set of series. Nothing is sent and no billing data is
// released. Reading the result for use later requires a fresh check against current Ediel.
export async function confirmInitialReply(db:Db,ref:Ref,displayed:string,port:SeriesReviewPort){
  return db.transaction(async tx=>{
    const {actor,digest,original,series}=await current(tx,ref,port)
    requireValid(digest===displayed && await port.hasViewed(tx,ref,actor,digest))
    const {rows,rawSha256}=original
    await confirmInitialMissingValuesReview({transaction:cb=>cb(tx)},{...ref,rows,rawSha256},async (t,row)=>{
      const approved=await port.authorize(t,row)
      return actor===approved?approved:null
    })
    for(const {row,data,view} of series){
      const email=data.email
      requireValid(email)
      const decisionId=crypto.randomUUID()
      const result=reconcileMissingValues({...data,email:{...email,review:{decisionId,reviewerId:actor,
        seriesSha256:view.seriesSha256,approved:true,authorized:true}}})
      requireValid(result.status==='ready' && result.billingBasis.emailSeriesSha256===view.seriesSha256)
      await tx.query(`insert into gridex_missing_values.series_review
        (inbound_id,row_index,company_id,environment,reviewer_id,decision_id,display_digest,series_digest)
        values ($1,$2,$3,'production',$4,$5,$6,$7)`,[ref.inboundId,row.row,ref.companyId,actor,decisionId,digest,view.seriesSha256])
    }
    requireValid(await port.currentSuperadmin(tx,ref.companyId)===actor)
    return {reviewed:rows.length}
  })
}

// A posted fingerprint is not proof of identity. Resolve the mailbox item and company
// from the authorized view on the server. Re-read everything under lock on submit.
export async function confirmInitialForm(db:Db,ref:Ref,posted:FormData,port:SeriesReviewPort){
  const token=posted.get('reviewToken')
  requireValid(posted.getAll('reviewed').length===1 && posted.get('reviewed')==='yes' &&
    posted.getAll('reviewToken').length===1 && typeof token==='string' && /^[a-f0-9]{64}$/.test(token))
  return confirmInitialReply(db,ref,token,port)
}

// A missing historic contract can prevent reading a series. A separate
// refusal may still be recorded for the verified, viewed original. It
// never approves a reading or closes the outstanding request.
type DeclineReason='question_history_unverified'|'source_incomplete'|'invalid_series'
async function refusal(tx:Tx,ref:Ref,reason:DeclineReason,port:SeriesReviewPort){
  requireValid(['question_history_unverified','source_incomplete','invalid_series'].includes(reason))
  const {actor,original,copy}=await displayedOriginal(tx,ref,port)
  const digest=createHash('sha256').update(JSON.stringify(['refuse-missing-series/1',ref.companyId,
    ref.inboundId,actor,reason,original.reviewDigest,original.rawSha256,original.ordinal,original.rows,
    copy.companyName,copy.original,copy.details.map(d=>[d.gridOwnerName,d.customerName])])).digest('hex')
  requireValid(await port.currentSuperadmin(tx,ref.companyId)===actor)
  return {digest,actor,original,copy}
}

export async function showRefusal(db:Db,ref:Ref,reason:DeclineReason,port:SeriesReviewPort){
  return db.transaction(async tx=>{
    const {digest,original,copy}=await refusal(tx,ref,reason,port)
    return {digest,reason,ordinal:original.ordinal,companyName:copy.companyName,original:copy.original,
      notice:'Avvisa bara detta svar. Inga mätvärden godkänns. Frågan om saknade värden är kvar.'}
  })
}

export async function refuseInitialReply(db:Db,ref:Ref,shown:string,reason:DeclineReason,confirmed:boolean,port:SeriesReviewPort){
  requireValid(confirmed===true)
  return db.transaction(async tx=>{
    const {digest,actor,original}=await refusal(tx,ref,reason,port)
    requireValid(digest===shown && await port.hasViewed(tx,ref,actor,digest))
    const result=await tx.query<{ok:boolean}>(`insert into gridex_missing_values.rejected_initial_review
        (inbound_id,company_id,grid_owner_id,environment,source_digest,review_digest,
          display_digest,decision_id,reviewer_id,reason)
      select inbound_id,company_id,grid_owner_id,environment,source_digest,review_digest,
          $3,$4,$5,$6
        from gridex_missing_values.receipt
        where inbound_id=$1 and company_id=$2 and environment='production' and decision='manual'
          and reason='initial_review' and source_digest=$7 and review_digest=$8
      returning true as ok`,
      [ref.inboundId,ref.companyId,digest,crypto.randomUUID(),actor,reason,original.rawSha256,original.reviewDigest])
    requireValid(result.rows.length===1 && result.rows[0].ok===true && await port.currentSuperadmin(tx,ref.companyId)===actor)
    return {rejected:true,approved:0,closeCase:false}
  })
}
