// r4456: 19.6, NY.53, NY.54
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { A, ACTOR, ADDRESS, AGENT, B, file, ID_A, ID_B, MAILBOX, MEMBER_A, MEMBER_AGENT, MEMBER_B, OPERATOR,
  prepareSharedAddress, prodat, sharedAddress, SMTP_ENV } from './helpers/sharedAddressStack'

const stack = createNativeRestStack()
const inbox = vi.hoisted(()=>({
  sources:[] as Array<{uid:number;source:Buffer}>,offline:true,opened:0,receivedAt:new Date(),seen:new Set<number>(),archived:[] as number[],
  deliver:vi.fn(async()=>{throw new Error('external_delivery_forbidden')}),
}))
vi.mock('nodemailer',()=>({default:{createTransport:()=>({sendMail:inbox.deliver})}}))
vi.mock('server-only',()=>({}))
vi.mock('next/headers',()=>({cookies:async()=>stack.cookieStore}))
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}))
vi.mock('@/lib/ediel/automationActor',()=>({resolveConfiguredEdielAutomationActorId:async()=>ACTOR}))
vi.mock('@/lib/inbound-mail/normalSwitchBirthProfile',()=>({resolveNormalSwitchBirthProfile:async()=>null}))
vi.mock('imapflow',async()=>{
  const { EventEmitter } = await import('node:events')
  return {ImapFlow:class extends EventEmitter {
    async connect(){inbox.opened++; if(inbox.offline) throw new Error('IMAP local outage')}
    get mailbox(){return {uidValidity:BigInt(1),path:'INBOX',uidNext:inbox.sources.length+1}}
    async getMailboxLock(){return {release:()=>undefined}}
    async search({uid,seen}:{uid?:string;seen?:boolean}){
      const [from,to]=(uid||'0:4294967295').split(':').map(Number)
      return inbox.sources.map(m=>m.uid).filter(id=>id>=from&&id<=to&&(seen!==false||!inbox.seen.has(id)))
    }
    async fetchOne(ref:string){
      const entry=inbox.sources.find(m=>m.uid===Number(ref))
      return entry?{...entry,internalDate:inbox.receivedAt,flags:new Set(inbox.seen.has(entry.uid)?['\\Seen']:[])}:false
    }
    async *fetch(query:{uid?:string;seen?:boolean}){for(const uid of await this.search(query)) yield await this.fetchOne(String(uid))}
    async messageFlagsAdd(uid:number){inbox.seen.add(uid);return true}
    async mailboxCreate(){return {created:true}}
    async messageMove(uid:number){inbox.archived.push(uid);return {uidMap:new Map()}}
    async logout(){}
  }}
})
vi.mock('@/components/admin/AdminHeader',()=>({default:()=>null}))
import { renderToStaticMarkup } from 'react-dom/server'
import InboundMailPage from '@/app/admin/inbound-mail/page'
import { POST } from '@/app/api/internal/inbound-mail/cron/route'
import { listEdielImapRetries, IMAP_BUSINESS_RECEIPT_PENDING } from '@/lib/inbound-mail/edielImapScan'
import { runEdielDriftAlarms } from '@/lib/ediel/ops/driftAlarms'

const s=sharedAddress(stack,inbox,request=>POST(request as NextRequest))
const drift=()=>runEdielDriftAlarms({environment:'production'})
async function poll(minutes=6){
  // Klockan passerar både ordinarie hämtning och första omförsöket för affärskvitto.
  vi.setSystemTime(new Date(Date.now()+minutes*60_000))
  const response = await POST(new NextRequest('https://ops.example.invalid/api/internal/inbound-mail/cron?environment=production',
    {method:'POST',headers:{authorization:'Bearer '+SMTP_ENV.CRON_SECRET}}))
  const result = await response.json()
  expect(response.status,JSON.stringify(result)).toBe(200)
  expect(await s.rows('select locked_by,locked_at from ediel_mailboxes')).toEqual([{locked_by:null,locked_at:null}])
}
beforeAll(async()=>{
  for(const [key,value] of Object.entries(SMTP_ENV)) vi.stubEnv(key,value)
  vi.stubEnv('EDIEL_MAILBOX_'+MAILBOX.replaceAll('-','_').toUpperCase()+'_PASSWORD','synthetic-only')
  await stack.start(prepareSharedAddress)
},300_000)
afterAll(async()=>{
  await stack.stop()
  vi.unstubAllEnvs()
  vi.useRealTimers()
  expect(inbox.deliver).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

const MAILBOX_FAILURE='Ett fel uppstod. Kontrollera brevlådans anslutning och körningshistorik.'

// 110. Fel vid första hämtningen och sista tvåminuterskörningen före återstart.
it.each([12,5,120,1440])('larmar för den delade postlådan och behandlar filens tre bolag en gång efter %i minuter',async duration=>{
  await s.clear()
  await s.seed(`delete from ediel_inbound_poll_runs; delete from ediel_drift_alarms;
    update ediel_mailboxes set last_polled_at=null,metadata='{"scope":"platform_shared"}'`)
  inbox.offline=true
  inbox.opened=0
  inbox.receivedAt=new Date(Date.now()+6*60_000)
  const recovery = Math.ceil(duration/2)*2
  const lastFailure = duration === 12 ? 6 : recovery-2
  s.deliver(file([prodat('1',ADDRESS),prodat('2',ID_A),prodat('3',ID_B)]))
  inbox.sources[0].uid=1
  await poll()
  expect(inbox.opened).toBe(1)
  stack.signIn(OPERATOR,AGENT)
  const stopped=renderToStaticMarkup(await InboundMailPage())
  expect(stopped).toContain(MAILBOX_FAILURE)
  expect(stopped).not.toContain('IMAP local outage')
  expect(inbox.seen.size).toBe(0)
  expect(await s.mails()).toEqual([])
  expect(await drift()).toMatchObject({created:1,unavailable:{},failedWrites:0,alarms:[{companyId:null,kind:'poll_failed'}]})
  await poll(lastFailure)
  expect(await drift()).toMatchObject({created:0,unavailable:{},failedWrites:0})
  for(const user of [ACTOR,OPERATOR,MEMBER_A,MEMBER_B,MEMBER_AGENT]){
    const alarms=JSON.parse(await s.visibleTo(user,'ediel_drift_alarms'))
    if(user===ACTOR||user===OPERATOR) expect(alarms).toMatchObject([{company_id:null,alarm_kind:'poll_failed',status:'open',raise_count:2}])
    else expect(alarms).toEqual([])
  }
  inbox.offline=false
  await poll(recovery-lastFailure)
  expect((await s.mails()).filter(m=>!m.split_parent_id)).toHaveLength(1)
  for(let n=0;n<2;n++) await poll()
  expect(await drift()).toMatchObject({created:0,resolved:1,unavailable:{},failedWrites:0})
  // De längre avbrotten passerar giltighetstiden för handläggarens inloggning.
  stack.signIn(OPERATOR,AGENT)
  expect(renderToStaticMarkup(await InboundMailPage())).not.toContain(MAILBOX_FAILURE)
  const parts=(await s.inbound()).filter(row=>row.company_id)
  const replies=await s.outbound()
  expect(parts.map(row=>row.company_id).sort()).toEqual([A,B,AGENT])
  expect(replies.filter(row=>row.message_family==='CONTRL')).toHaveLength(1)
  expect(replies.filter(row=>row.message_family==='APERAK').map(row=>row.company_id).sort()).toEqual([A,B,AGENT])
  // Ett sparat original och köade svar räcker inte för Seen. De fiktiva
  // bytena saknar kundmatchning och affärskvitto. UID måste gå att följa upp.
  expect(inbox.opened).toBe(5)
  const [box]=await s.rows<{metadata:Parameters<typeof listEdielImapRetries>[0]}>('select metadata from ediel_mailboxes')
  expect(listEdielImapRetries(box.metadata)).toMatchObject([{uid:1,attempts:2,reason:IMAP_BUSINESS_RECEIPT_PENDING}])
  expect(inbox.seen.size).toBe(0)
  expect(inbox.archived).toEqual([])
  expect((await s.mails()).filter(m=>!m.split_parent_id)).toHaveLength(1)
},180_000)
