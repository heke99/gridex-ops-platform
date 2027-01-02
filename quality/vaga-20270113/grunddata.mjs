// Endast lokal jämförelse. Ingen anslutning, användare, bolagsdata eller tilldelning i drift.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const read = p => fs.readFileSync(p, 'utf8')
const plan = name => JSON.parse(read('scripts/gridex-aud-003-' + name + '.json'))
const dir = 'quality/vaga-20270113/'
const foundation = plan('foundation-order').foundation
const extra = plan('legacy-foundation.additions')
const derived = { ...plan('legacy-foundation').derivedBootstrap, ...extra.derivedBootstrap }
const exclude = new Set(plan('noncanonical-artifacts').artifacts.map(e => e.path))
for (const path of [...foundation, ...extra.interleaved.map(x => x.path)]) {
  const d = derived[path]
  if (!d?.preserveSourceReplay) exclude.add(d?.source ?? path)
}
const adapter = new Map(Object.entries(derived).filter(([,d]) => d.execution === 'sourcePosition').map(([path,d]) => [d.source,path]))
const inputs = [...foundation]
for (const name of fs.readdirSync('supabase/migrations').sort()) {
  const path = 'migrations/' + name
  if (!/^\d{14}_.+\.sql$/.test(name) || exclude.has(path)) continue
  for (const step of extra.interleaved) if (step.beforeLedgerVersion === name.slice(0,14)) inputs.push(step.path)
  inputs.push(adapter.get(path) ?? path)
}
assert.equal(new Set(inputs).size, inputs.length)
const hash = createHash('sha256').update(inputs.map(p => 'supabase/'+p+'\n').join('')).digest('hex')
console.log(inputs.length,'filer i körordning',hash)

// Kör bara katalogernas egna satser i en ny minnesdatabas. Behåll strängar som innehåller semikolon.
const db = new PGlite()
await db.exec('create schema gridex_ediel_retention')
const insertion = /^\s*(?:(?:insert\s+into|update|delete\s+from)\s+(?:public\.)?(?:roles|permissions|role_permissions|canonical_tenant_access_role_mapping)\b|(?:create\s+table|insert\s+into)\s+gridex_ediel_retention\.decision_evidence_catalog\b)(?:[^';]|'(?:''|[^'])*')*;/gim
const setup = read('supabase/'+inputs[0]).match(/^create table if not exists public\.(?:roles|role_permissions|permissions) \([^;]+;/gim)
assert.equal(setup.length, 3)
await db.exec(setup.join('\n'))
const roleSql = read('supabase/migrations/20270120680651_request_saved_contract_signature.sql')
const staffProfile = roleSql.match(/^CREATE OR REPLACE FUNCTION public\.gridex_staff_role_profile_v1[\s\S]*?^\$\$;/m)[0]
await db.exec(staffProfile)
const staff = JSON.parse(staffProfile.match(/'({.*})'::jsonb/)[1])
const mapping = read('supabase/migrations/20260802203000_canonical_runtime_consistency_hardening.sql')
await db.exec(mapping.match(/create table if not exists public\.canonical_tenant_access_role_mapping[^;]*;/i)[0])
const inserted = new Map()
const topLevel = new Map()
const systemRoles = new Set()
let statements = 0
for (const path of inputs) {
  const sql = read('supabase/'+path).replace(/^[ \t]*--[^\n]*/gm,'')
  for (const [,role] of sql.matchAll(/\bcreate\s+role\s+(gridex_\w+)/ig)) systemRoles.add(role)
  for (const [,table] of sql.matchAll(/\binsert\s+into\s+(?:public\.)?([a-z_]\w*)(?![\w.])/ig)) {
    if (!inserted.has(table)) inserted.set(table, path)
  }
  // Markera INSERT utanför dollarsträngar separat. Kan ändå vara villkorat eller en återfyllning.
  const plain = sql.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g,'').replace(/\/\*[\s\S]*?\*\//g,'')
  for (const [,table] of plain.matchAll(/^\s*insert\s+into\s+(?:public\.)?([a-z_]\w*)(?![\w.])/gim)) {
    if (!topLevel.has(table)) topLevel.set(table,path)
  }
  // Dessa block väljer kolumner efter katalogens form och bygger INSERT med format().
  for (const [block] of sql.matchAll(/^do\s+(\$(?:permissions)?\$)[\s\S]*?\1;/gim)) {
    if (!/'insert into public\.permissions/i.test(block)) continue
    assert.match(path,/202607(05100000|18161000|20233000|26010000|28190000)/)
    await db.exec(block)
    statements++
  }
  for (const [statement] of sql.matchAll(insertion)) {
    // Enbart uppslaget som används för att sätta nycklarna i 20261001064500.
    if (/^\s*insert into gridex_ediel_retention/i.test(statement) && !path.includes('20261001064500')) continue
    // Den tidiga integrationsloopen i 20260705100000 körs före första rollen.
    if (statement.includes('v_role.id')) {
      assert.match(path,/20260705100000/)
      assert.equal((await db.query('select 1 from roles')).rows.length,0)
      continue
    }
    try { await db.exec(statement); statements++ }
    catch (e) { console.error(path,statement.slice(0,200),e.message); process.exit(1) }
  }
}
const keys = async table => new Set((await db.query('select key from ' + table + ' where is_active')).rows.map(r => r.key))
const roles = await keys('roles'), permissions = await keys('permissions')
const granted = (await db.query(`select r.key role, p.key permission from role_permissions rp
  join roles r on r.id=rp.role_id join permissions p on p.id=rp.permission_id where rp.effect='allow' order by r.key,p.key`)).rows
const memberships = new Map((await db.query('select role_key,membership_role from canonical_tenant_access_role_mapping where is_assignable')).rows.map(r=>[r.role_key,r.membership_role]))
assert.ok(memberships.size > 0)
const schema = read('supabase/schema.sql')
const tables = new Set([...schema.matchAll(/^CREATE TABLE public\.(\w+) /gm)].map(m=>m[1]))
// Syntaxprov för jämförelsen. Övriga register är avsiktligt tomma här.
const comparison = read(dir+'jamfor-grunddata.sql')
for (const [,table] of comparison.matchAll(/count\(\*\) (?:AS antal )?FROM public\.(\w+)/g)) {
  assert.ok(tables.has(table),table)
  await db.exec('create table public.' + table + ' ()')
}
const [,roleRows,permissionRows,registerRows] = await db.exec(comparison)
console.log('Jämförelserader',roleRows.rows.length,permissionRows.rows.length,registerRows.rows.length)
await db.close()
console.log(statements, 'SQL-satser', [...systemRoles], [...roles], permissions.size, granted)
const catalog = read('lib/rbac/catalog.ts')
const literals = text => Array.from(text.matchAll(/\bkey:\s*'([a-z0-9_.]+)'/g), m=>m[1])
const [roleList, permissionList] = catalog.split('const PERMISSION_CATALOG:')
const roleKeys = new Set(literals(roleList))
const permissionKeys = new Set(literals(permissionList))
const access = read('lib/admin/accessModel.ts')
const model = access.split('export const ROLE_PERMISSION_PROFILES:')[1].split('\n}')[0]
const profiles = new Map([...model.matchAll(/^  (\w+): \{[\s\S]*?permissions:\s*\[([^\]]*)\]/gm)].map(([,name,rights]) =>
  [name, [...rights.matchAll(/'([a-z0-9_.]+)'/g)].map(m=>m[1])]))
assert.equal(profiles.size,[...model.matchAll(/^  \w+: \{/gm)].length)
assert.ok(roleKeys.size && permissionKeys.size && profiles.size)
const required = new Set([...permissionKeys,...[...profiles.values()].flat(), ...Object.values(staff).flat()])
for (const [key,rights] of Object.entries(staff)) {
  assert.deepEqual([...new Set(profiles.get(key))].sort(), [...new Set(rights)].sort(),key)
}
const pageRequirements = [...access.matchAll(/(?:anyOf|allOf):\s*\[([^\]]*)\]/g)].flatMap(([,keys])=>[...keys.matchAll(/'([\w.]+)'/g)].map(m=>m[1]))
const sqlRequirements = [...schema.matchAll(/gridex_actor_has_company_permission\([^,()]+,[^,()]+,\s*'([\w.]+)'/g)].map(m=>m[1])
const additional = new Set([...pageRequirements,...sqlRequirements,'admin.dashboard.read','ediel.read'])
assert.deepEqual(new Set(Object.keys(staff)),new Set(profiles.keys()))
const missing = Array.from(new Set([...required,...additional])).filter(name=>!permissions.has(name))
console.log(roleKeys.size, permissionKeys.size, profiles.size, required.size, memberships.size, 'saknas',missing)
const save = (name,header,rows) => fs.writeFileSync(dir+name+'.tsv',[header,...rows].map(row=>row.join('\t')).join('\n')+'\n')
const mark = ok => ok ? 'ja' : 'nej'
save('roller',['Roll','Medlemsroll vid tilldelning','I katalogen','I kodprofil','Aktiv databasrad','Rättigheter i profil','Rättigheter i databas'],[...new Set([...roleKeys,...profiles.keys(),...memberships.keys(),...roles,'platform_admin'])].sort()
  .map(role=>[role,memberships.get(role)??'–',mark(roleKeys.has(role)),mark(profiles.has(role)),mark(roles.has(role)),(profiles.get(role)??[]).join(', ') || '–',granted.filter(g=>g.role===role).map(g=>g.permission).join(', ') || '–']))
save('behorigheter',['Behörighet','I katalogen','Aktiv databasrad','Kodprofiler'],[...new Set([...required,...permissions,...additional])].sort()
  .map(key=>[key,mark(permissionKeys.has(key)),mark(permissions.has(key)),[...profiles].filter(([,rights])=>rights.includes(key)).map(([role])=>role).join(', ') || '–']))
// API-klientens behörigheter har ett separat register.
const api = read('lib/api/publicRouteRegistry.ts')
const collectScopes = source => new Set([...source.matchAll(/(?:CUSTOMER_PORTAL_READ_SCOPES =|scopes:)\s*\[([^\]]*)\]/g)].flatMap(([,keys])=>[...keys.matchAll(/'([\w.]+)'/g)].map(m=>m[1])))
const routeScopes = collectScopes(api)
const groupScopes = collectScopes(read('lib/integrations/apiClientScopes.ts'))
const portalScopes = new Set([...read('lib/integrations/apiClientScopes.ts').split('export const CUSTOMER_PORTAL_SCOPES = [')[1].split(']')[0].matchAll(/'([\w.]+)'/g)].map(m=>m[1]))
const scopes = new Set([...routeScopes,...groupScopes,...portalScopes])
console.log('API-behörigheter',scopes.size,routeScopes.size,groupScopes.size)
save('api',['Behörighet för API-klient','I publika väglistan','I klientgrupper','I CUSTOMER_PORTAL_SCOPES'],[...scopes].sort().map(key=>[key,mark(routeScopes.has(key)),mark(groupScopes.has(key)),mark(portalScopes.has(key))]))
const targets = new Map()
for(const root of ['lib','app','components']) for(const file of fs.readdirSync(root,{recursive:true}).sort()) {
  if (!/\.tsx?$/.test(file)) continue
  const path = join(root,file)
  const src = read(path)
  for(const match of src.matchAll(/(?:\.from\s*\(|\btenant(?:Select|Update|Insert|Delete|Upsert)\s*\([^,\n]+,)\s*['"]([a-z][a-z0-9_]+)['"]/g)) {
    const table = match[1]
    if (!targets.has(table)) targets.set(table,path+':'+src.slice(0,match.index).split('\n').length)
  }
}
save('tabeller',['Tabell','Exempel på anrop','Första synliga INSERT utanför dollarsträng','Första synliga INSERT oavsett placering'],[...tables].sort()
  .map(k=>[k,targets.get(k)??'–',topLevel.get(k)??'–',inserted.get(k)??'–']))
