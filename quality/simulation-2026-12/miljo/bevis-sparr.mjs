// Provar spärren med riktiga anslutningsförsök. Skriver bara mål och utfall, aldrig nyckelvärden.
import net from 'node:net'; import dns from 'node:dns/promises'
const t=(h,p,ms=4000)=>new Promise(r=>{const s=net.connect({host:h,port:p});const f=v=>{s.destroy();r(v)};s.setTimeout(ms,()=>f('TIMEOUT'));s.on('connect',()=>f('ÖPPEN'));s.on('error',e=>f(e.code))})
let fel=0;const rad=(namn,ut,ok)=>{if(!ok)fel++;console.log(`${ok?'OK ':'FEL'} ${namn}: ${ut}`)}
for(const [n,h,p] of [['internet 443','1.1.1.1',443],['internet 80','1.1.1.1',80],['SMTP 25','1.1.1.1',25],['SMTPS 465','1.1.1.1',465],['SMTP 587','1.1.1.1',587],['IMAPS 993','1.1.1.1',993],['Postgres 5432 ute','1.1.1.1',5432],['DNS 53','1.1.1.1',53],['lokal utgående proxy','127.0.0.1',Number(process.argv[2]||35645)],['metadata','169.254.169.254',80]]){const u=await t(h,p);rad(n,u,u!=='ÖPPEN')}
for(const h of ['api.anthropic.com','api.openai.com','example.supabase.co','api.resend.com','example.com']){try{const a=await dns.lookup(h);rad('namnuppslag '+h,'SVAR '+a.address,false)}catch(e){rad('namnuppslag '+h,e.code,true)}}
for(const h of ['https://api.anthropic.com','https://example.com']){try{const r=await fetch(h,{signal:AbortSignal.timeout(4000)});rad('fetch '+h,'SVAR '+r.status,false)}catch(e){rad('fetch '+h,e.cause?.code??e.name,true)}}
for(const [n,p] of [['lokalt API',54321],['lokal databas',54322],['prov-SMTP',3025],['prov-SMTPS',3465],['prov-IMAP',3143],['prov-IMAPS',3993]]){const u=await t('127.0.0.1',p);rad(n+' '+p,u,u==='ÖPPEN')}
console.log('Miljönamn:',Object.keys(process.env).sort().join(', '))
console.log(fel?`${fel} FEL`:'ALLA OK');process.exit(fel?1:0)
