const source=require('node:fs').readFileSync('export.cjs','utf8')
const at=source.indexOf(' const groups=[]')
if(at<1)throw Error('wrong harness')
const cases=String.raw`
const inputs=[0,1].map(n=>({evidenceReference:'intyg:'+uuid(),approvedAt:'2026-01-03T00:0'+n+':00+00:00'}))
const snapshotId=uuid(),hash=hex('sha256','localSyntheticSnapshot:'+snapshotId)
seed({inputs,snapshotId,hash,checks:[],events:[],strict:true,sub:'SCH'})
assert.equal(await attempt(),'waiting')
assert.equal(await attempt(),'sentinel')
const trial=state.events[1].metadata.previewMetadata.selection
const loadReady=bound=>getCompanyProductionReadiness(company,{checkedBy:actor,...(bound?{prodatTrial:bound}:{})})
const id=trial.routeProfileId
const p=rows.ediel_route_profiles.find(r=>r.id===id)
const before=structuredClone(p)
const regular=await loadReady()
assert.equal(regular.summary.activeProductionProdatRouteProfileId,wizardId)
assert.equal(regular.summary.receiverSubAddress,'OLD')
assert.equal(regular.summary.actorRole,'supplier')
console.log('PASS normal dashboard still uses the configured primary')
for(const [title,mutate] of [
 ['wrong version',x=>{x.routeVersion='6'}],
 ['wrong selected code',x=>{x.messageCode='Z01'}],
 ['wrong role',x=>{x.actorRole='supplier'}],
 ['missing route',x=>{x.routeProfileId=uid(95)}],
 ['template instead of business route',x=>{x.routeProfileId=wizardId}],
 ['conflicting subaddress',x=>{p.receiver_sub_address='OTHER'}],
 ['override message subaddress',x=>{p.receiver_message_subaddress='OTHER'}],
 ['different environment',x=>{p.environment='test'}],
 ['disabled',x=>{p.is_enabled=false}],
 ['not enabled for preparation',x=>{p.production_mode='live'}],
 ['wrong source',x=>{p.receiver_source='selected_metering_point_grid_owner'}],
 ['wrong binding',x=>{p.metadata.sender_settings_id=uid(10)}],
 ['another tenant',x=>{p.company_id=uid(92)}]
]){
 const x=structuredClone(trial)
 mutate(x)
 const g=await loadReady(x)
 assert(g.blockingIssues.length>0,title)
 assert.notEqual(g.summary.activeProductionProdatRouteProfileId,wizardId)
 console.log('PASS',title,'blocked')
 for(const key of Object.keys(p))delete p[key]
 Object.assign(p,structuredClone(before))
}
const after=await loadReady(trial)
assert.equal(after.blockingIssues.length,0)
assert.equal(after.summary.activeProductionProdatRouteProfileId,id)
assert.equal(after.summary.receiverSubAddress,'SCH')
console.log('PASS original bound profile still passes')
})().catch(err=>{console.error(err);process.exitCode=1})
`
new Function('require',source.slice(0,at)+cases)(require)
