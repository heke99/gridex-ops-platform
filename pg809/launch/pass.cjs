const fs=require('node:fs'),path=require('node:path')
const { createHash }=require('node:crypto')
const base='/tmp/gridex-screen774'
const ts=require(base+'/node_modules/typescript/lib/typescript.js')
const {snapshot,files}=JSON.parse(fs.readFileSync(0,'utf8'))
const cache=new Map()
function load(spec) {
  if(spec==='server-only') return {}
  if(spec==='@/lib/supabase/service') return {supabaseService:new Proxy({}, {get(){throw Error('offline')}})}
  if(spec==='node:crypto'||spec==='node:util') return require(spec)
  if(spec==='zod'||spec==='fast-xml-parser') return require(base+'/node_modules/'+spec)
  const name=spec.replace(/^(@\/lib\/actor-registry\/|\.\/)/,'')
  if(!/^[a-zA-Z]+$/.test(name)) throw Error('undeclared dependency '+spec)
  if(!cache.has(name)){
    const mod={exports:{}}
    cache.set(name,mod)
    const source=files[name];if(!source)throw Error('missing fixture input '+name)
    const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
    Function('module','exports','require',js)(mod,mod.exports,load)
  }
  return cache.get(name).exports
}
const {buildRegistryFileReview}=load('./registryFileReview')
const {parseActorRegistryXml}=load('./parseActorRegistryXml')
const {reviewedElectricityRecords}=load('./registryPublicationRecords')
function company(id,role='Netowner'){
  const route=family=>'<EDIFACTDetails Type="'+family+'"><CommunicationAddress Type="SMTP">team'+id+'@example.invalid</CommunicationAddress><PartyId IdCodeQualifier="160" IdCodeResponsible="SVK">'+id+'</PartyId><InterchangePartyId IdCodeQualifier="ZZ">'+id+'</InterchangePartyId>'+(family==='PRODAT'?'<Subaddress>SCH</Subaddress>':'')+'<EDICharset>UNOC</EDICharset><EDISyntax>3</EDISyntax></EDIFACTDetails>'
  return '<Company><Name>Sjö Elnät '+id+'</Name><Identifiers><Key Type="EdielId">'+id+'</Key><Key Type="OrgNo">555555-'+id.slice(-4)+'</Key></Identifiers><Roles><Role>'+role+'</Role></Roles><EdielAddressing>'+(id==='70103'?'':route('PRODAT'))+route('UTILTS')+'</EdielAddressing></Company>'
}
const xml='<CompanyListMessage><Header GeneratedAt="2026-12-27T15:52:55Z"/><Market Code="EL" CountryCode="SE">'+company('70104','Netowner</Role><Role>PowerSupplier')+company('70103')+company('70101')+company('70102','PowerSupplier')+company('91999')+'</Market><Market Code="GAS" CountryCode="SE">'+company('70303')+'</Market></CompanyListMessage>'

const parsed=parseActorRegistryXml(xml)
const plan=buildRegistryFileReview(parsed,snapshot)
const {records}=reviewedElectricityRecords({bytes:Buffer.from(xml),sourceSha256:createHash('sha256').update(xml).digest('hex'),snapshotSha256:snapshot.snapshotHash,plan},snapshot)
if(records.length!==4||!records.some(r=>r.edielId==='70101'&&r.routes.length===2)||!records.some(r=>r.edielId==='70104'&&r.roles.length===2))throw Error('unexpected projection')
process.stdout.write(JSON.stringify({xml,plan:plan.publication,review:plan,records,gas:parsed.find(x=>x.market==='GAS'),test:parsed.find(x=>x.edielId==='91999')}))
