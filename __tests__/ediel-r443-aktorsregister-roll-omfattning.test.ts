// r443: aktörsregister
// Ägarbeslut 2026-12-21: aktörsimporten tar bara med nätägare, elleverantörer och
// balansansvariga.
// Del 1: rollfiltret och vyn, utan I/O.
// Del 2: riktig adminåtgärd (förhandsgranskning, IMPORTERA, upprepning) mot den
// installerade atomära registerägaren i PGlite (samma harness som
// ediel-actor-registry-real-export-sql.test.ts). Registerläget för Tieto, Div3rsa,
// EG, Svenska kraftnät och Nord Pool är det som lästes i produktion 2026-12-21
// (bara företagsidentiteter);
// identiteter, namn och roller som i companies (2).xml. Adresser är syntetiska.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { randomUUID } from 'node:crypto'
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { beforeAll, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
type Db = { query: (sql: string, args?: unknown[]) => Promise<{ rows: Row[] }>; exec: (sql: string) => Promise<unknown> }
const io = vi.hoisted(() => ({ db: null as null | Db, owners: [] as Row[], audits: [] as Row[] }))

function table(name: string) {
  let op: 'select' | 'insert' | 'update' = 'select', payload: Row = {}, where: [string, unknown] | null = null
  const enc = (value: unknown) => value !== null && typeof value === 'object' ? JSON.stringify(value) : value
  const exec = async (single: boolean) => {
    const db = io.db!, fields = Object.keys(payload)
    try {
      if (op === 'insert') {
        const result = await db.query(`INSERT INTO public.${name}(${fields.join(',')}) VALUES(${fields.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING id`, fields.map(f => enc(payload[f])))
        return { data: single ? result.rows[0] : result.rows, error: null }
      }
      if (op === 'update') {
        await db.query(`UPDATE public.${name} SET ${fields.map((f, i) => `${f}=$${i + 1}`).join(',')} WHERE ${where![0]}=$${fields.length + 1}`, [...fields.map(f => enc(payload[f])), where![1]])
        return { data: null, error: null }
      }
      return { data: (await db.query(`SELECT metadata FROM public.${name} WHERE ${where![0]}=$1`, [where![1]])).rows[0] ?? null, error: null }
    } catch (error) { return { data: null, error } }
  }
  const query = {
    insert(value: Row) { op = 'insert'; payload = value; return query },
    update(value: Row) { op = 'update'; payload = value; return query },
    select() { return query },
    eq(column: string, value: unknown) { where = [column, value]; return query },
    single: () => exec(true), maybeSingle: () => exec(true),
    then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => exec(false).then(ok, ko),
  }
  return query
}
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(name: string) {
      if (name !== 'platform_actor_import_runs' && name !== 'platform_actor_import_issues') throw Error('Unexpected table: ' + name)
      return table(name)
    },
    async rpc(name: string, a: Row) {
      const db = io.db!
      const calls: Record<string, [string, unknown[]]> = {
        ediel_read_actor_registry_batch_v1: ['SELECT public.ediel_read_actor_registry_batch_v1($1,$2,$3,$4) data', [a.p_actor_user_id, a.p_source_base64, a.p_source_sha256, a.p_source_kind]],
        ediel_apply_actor_registry_v1: ['SELECT public.ediel_apply_actor_registry_v1($1,$2,$3,$4,$5,$6::jsonb) data', [a.p_actor_user_id, a.p_source_base64, a.p_source_sha256, a.p_source_kind, a.p_source_filename, JSON.stringify(a.p_records)]],
        ediel_read_registry_preview_snapshot_v1: ['SELECT public.ediel_read_registry_preview_snapshot_v1($1,$2::text[]) data', [a.p_actor_user_id, a.p_ediel_ids]],
      }
      if (!calls[name]) throw Error('Unexpected RPC: ' + name)
      rpcLog.push({ name, args: a })
      await db.exec('SET ROLE service_role')
      try { return { data: (await db.query(...calls[name])).rows[0].data, error: null } } catch (error) { return { data: null, error } } finally { await db.exec('RESET ROLE') }
    },
  },
}))
vi.mock('@/lib/actor-registry/gridOwnerSupabasePort', () => ({
  createSupabaseGridOwnerPort: () => ({
    listGridOwners: async () => io.owners.map(row => ({ ...row })),
    updateGridOwner: async () => true,
    insertGridOwner: async (row: Row) => { const id = `grid-owner-${io.owners.length + 1}`; io.owners.push({ ...row, id, company_id: null }); return { id } },
  }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: '00000000-0000-4000-8000-000000000001' }) }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: async (row: Row) => { io.audits.push(row) } }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({}))

import ImportRoleScopeSummary from '@/app/admin/ediel/actors/ImportRoleScopeSummary'
import { ACTOR_IMPORT_NO_SOURCE_ROLE, applyActorImportRoleScope } from '@/lib/actor-registry/importRoleScope'
import { carryForwardTxtRegistryFacts, scopeActorRegistryImport } from '@/lib/actor-registry/importActorRegistry'
import { parseActorRegistryXml } from '@/lib/actor-registry/parseActorRegistryXml'
import { parseActorRegistryTxt } from '@/lib/actor-registry/parseActorRegistryTxt'

const rpcLog: Array<{ name: string; args: Row }> = []

function route(family: string, id: string) {
  return `<EDIFACTDetails Type="${family}"><EDICharset>UNOC</EDICharset><EDISyntax>3</EDISyntax>`
    + `<CommunicationAddress Type="SMTP">r443-${id}-${family.toLowerCase()}@example.invalid</CommunicationAddress><InterchangePartyId IdCodeQualifier="ZZ">${id}</InterchangePartyId>`
    + `<PartyId IdCodeQualifier="160" IdCodeResponsible="SVK">${id}</PartyId></EDIFACTDetails>`
}
function company(name: string, edielId: string, org: string, roles: string[], withRoutes = true, eic = '', svk = '') {
  return `<Company><Name>${name}</Name><Identifiers><Key Type="EdielId">${edielId}</Key>${org ? `<Key Type="OrgNo">${org}</Key>` : ''}${eic ? `<Key Type="EIC">${eic}</Key>` : ''}${svk ? `<Key Type="SvKId">${svk}</Key>` : ''}</Identifiers>`
    + `<Addresses><Address Type="Postal"><CountryCode>SE</CountryCode></Address></Addresses><Roles>${roles.map(r => `<Role>${r}</Role>`).join('')}</Roles>`
    + `<EdielAddressing>${withRoutes ? `<EDIFACTAddressing>${route('PRODAT', edielId)}${route('UTILTS', edielId)}</EDIFACTAddressing>` : ''}</EdielAddressing></Company>`
}
const EG_ROLES = ['SystemSupplier', 'ESP']
const xml = '<?xml version="1.0"?><CompanyListMessage><Header GeneratedAt="2026-12-20T17:31:24Z" /><Market Code="EL" CountryCode="SE">'
  + company('Gridex EL AB', '21660', '559416-7149', ['PowerSupplier', 'ASP', 'ESCO'])
  + company('Svenska kraftnät', '10000', '202100-4284', ['Netowner', 'PowerSupplier', 'BalanceResponsible', 'SystemSupplier'], true, '10X1001A1001A418', 'SVK')
  + company('Exempel Elhandel AB', '99101', '559999-0001', ['PowerSupplier', 'Trader'])
  + company('Tieto Sweden AB (syst.)', '92100', '556052-7466', ['SystemSupplier', 'ESP'])
  + company('Tieto Sweden AB (syst.)', '92300', '97590832112', ['SystemSupplier'])
  + company('Tieto Sweden AB (syst.)', '92190', '556052-7466', ['SystemSupplier'])
  + company('Trafexa Nordic AB', '92825', '556855-4884', ['SystemSupplier'], false)
  + ['92900', '92140', '94000'].map(id => company('EG Sverige AB', id, '556164-5648', EG_ROLES)).join('')
  + company('eSett Oy', '71100', '2541178-6', ['Imbalancesettlementresponsible'])
  + company('Nord Pool Elbas', '10005', '', ['BalanceResponsible'], false, '', 'NPX')
  + company('Nord Pool AB', '10006', '556736-1026', ['BalanceResponsible'], false, '', 'NPL')
  + company('Exempel utan roll AB', '99102', '559999-0002', [])
  + '</Market><Market Code="GAS" CountryCode="SE">'
  + ['92140', '94000'].map(id => company('EG Sverige AB', id, '556164-5648', EG_ROLES)).join('')
  + '</Market></CompanyListMessage>'
const IN_SCOPE = ['10000', '10005', '10006', '21660', '99101']
const OUT_OF_SCOPE = ['71100', '92100', '92140', '92140', '92190', '92300', '92825', '92900', '94000', '94000', '99102']

describe('rollfilter: bara nätägare, elleverantörer och balansansvariga', () => {
  const { actors, scope } = applyActorImportRoleScope(parseActorRegistryXml(xml))
  it('importerar blandade aktörer med bara de ingående rollerna och listar resten', () => {
    expect(actors.map(a => a.edielId).sort()).toEqual(IN_SCOPE)
    expect(Object.fromEntries(actors.map(a => [a.edielId, a.roles]))).toEqual({
      21660: ['electricity_supplier'], 10000: ['grid_owner', 'electricity_supplier', 'balance_responsible'], 99101: ['electricity_supplier'],
      10005: ['balance_responsible'], 10006: ['balance_responsible'],
    })
    // Källans rollkoder bevaras oförändrade i källposten.
    expect(actors.find(a => a.edielId === '10000')!.raw.originalRoles).toEqual(['Netowner', 'PowerSupplier', 'BalanceResponsible', 'SystemSupplier'])
    expect(scope).toMatchObject({ label: 'Utanför importens omfattning', includedRoles: ['grid_owner', 'electricity_supplier', 'balance_responsible'], sourceRecords: 16, inScope: 5, outOfScopeCount: 11, narrowedCount: 3 })
    expect(scope.outOfScope.map(r => r.edielId).sort()).toEqual(OUT_OF_SCOPE)
    expect(scope.outOfScope.find(r => r.edielId === '92825')).toEqual({ name: 'Trafexa Nordic AB', edielId: '92825', market: 'EL', sourceRoles: ['SystemSupplier'], unclearSourceRoles: [], skippedRoles: ['system_supplier'] })
    // Systemleverantör som också är balansansvarig: bara systemleverantörsrollen hoppas över.
    expect(scope.narrowed.find(r => r.edielId === '10000')).toMatchObject({ importedRoles: ['grid_owner', 'electricity_supplier', 'balance_responsible'], skippedRoles: ['system_supplier'] })
    expect(scope.narrowed.find(r => r.edielId === '21660')).toMatchObject({ importedRoles: ['electricity_supplier'], skippedRoles: ['other', 'energy_service_company'], unclearSourceRoles: ['ASP'] })
  }, 30000)
  it('gissar inte oklara rollkoder utan listar dem', () => {
    expect(scope.unclearRoleCodes).toEqual([
      { code: ACTOR_IMPORT_NO_SOURCE_ROLE, records: 1 }, { code: 'ASP', records: 1 },
      { code: 'Imbalancesettlementresponsible', records: 1 }, { code: 'Trader', records: 1 },
    ])
    expect(scope.outOfScope.find(r => r.edielId === '71100')).toMatchObject({ unclearSourceRoles: ['Imbalancesettlementresponsible'], skippedRoles: ['other'] })
    expect(scope.outOfScope.find(r => r.edielId === '99102')).toMatchObject({ sourceRoles: [], unclearSourceRoles: [ACTOR_IMPORT_NO_SOURCE_ROLE] })
  }, 30000)
  it('håller en delad EIC på hela källan innan omfattningen avgörs', () => {
    const shared = '<Market Code="EL" CountryCode="SE">' + company('Nät AB', '99201', '559999-0003', ['Netowner'], true, '46X000000000001A')
      + company('System AB', '99202', '559999-0004', ['SystemSupplier'], true, '46X000000000001A') + '</Market>'
    const [kept] = scopeActorRegistryImport(parseActorRegistryXml(shared)).actors
    expect(kept).toMatchObject({ edielId: '99201', eic: null, raw: { heldAmbiguousSecondaryIdentifiers: { eic: '46X000000000001A' } } })
  }, 30000)
  it('TXT: roll från registret används, okänd roll hoppas över och listas', () => {
    const text = 'Market;CompanyName;SvkId;EdielId;Address1;Address2;PostCode;Place;CountryCode;WebSiteAddress;Type PRODAT;SubAddress;CommunicationAddress;InterchangePartyId;PartyId\n'
      + 'EL;Exempel Nät AB;;99301;;;;;SE;;PRODAT;;a@example.invalid;99301;99301\nEL;Okänd AB;;99302;;;;;SE;;PRODAT;;b@example.invalid;99302;99302\n'
    const parsed = parseActorRegistryTxt(text)
    const carried = carryForwardTxtRegistryFacts(parsed, [{ edielId: '99301', market: 'EL', roles: ['grid_owner', 'balance_responsible', 'system_supplier'], routes: [], orgNumber: null }])
    const { actors: txt, scope: txtScope } = applyActorImportRoleScope(carried)
    expect(txt.map(a => [a.edielId, a.roles])).toEqual([['99301', ['grid_owner', 'balance_responsible']]])
    expect(txtScope.narrowed).toMatchObject([{ edielId: '99301', sourceRoles: ['grid_owner', 'balance_responsible', 'system_supplier'], unclearSourceRoles: [], skippedRoles: ['system_supplier'] }])
    expect(txtScope.outOfScope).toMatchObject([{ edielId: '99302', sourceRoles: [], unclearSourceRoles: [ACTOR_IMPORT_NO_SOURCE_ROLE] }])
  }, 30000)
  it('vyn visar överhoppade rader för både förhandsgranskning och tillämpning utan att kalla dem konflikter', () => {
    for (const metadata of [{ mode: 'preview', preview: { importRoleScope: scope } }, { mode: 'apply', importRoleScope: scope }]) {
      const html = renderToStaticMarkup(React.createElement(ImportRoleScopeSummary, { metadata }))
      expect(html).toContain('Utanför importens omfattning: 11')
      expect(html).toContain('Importen tar bara med nätägare, elleverantörer och balansansvariga.')
      expect(html).toContain('Trafexa Nordic AB · Ediel-ID 92825 · EL · roller i filen: SystemSupplier')
      expect(html).toContain('Importeras bara med sina ingående roller: 3')
      expect(html).toContain('importeras som nätägare, elleverantör, balansansvarig')
      expect(html).toContain('Oklara rollkoder (gissas inte)')
      expect(html).not.toMatch(/spärrad|konflikt:/i)
    }
    expect(renderToStaticMarkup(React.createElement(ImportRoleScopeSummary, { metadata: { mode: 'preview', preview: {} } }))).toBe('')
  }, 30000)
})

const TIETO = '0d238812-0000-4000-8000-000000000001', DUPE = '0cb01a2f-0000-4000-8000-000000000002', LEGAL = '0cd5eff5-0000-4000-8000-000000000003'
const EG = '0fbc30a2-0000-4000-8000-000000000004', SVK = '0bb5dd9a-0000-4000-8000-000000000005', NPE = '0a75e5f4-0000-4000-8000-000000000006', NPAB = '0cc9dc65-0000-4000-8000-000000000007'
const EXCLUDED = [TIETO, DUPE, EG]
const proof: Row = {}

async function probe({ db }: { db: Db }) {
  io.db = db
  const ids = [...IN_SCOPE, ...OUT_OF_SCOPE]
  proof.preexisting = (await db.query("SELECT identifier_value FROM platform_actor_identifiers WHERE identifier_type='EdielId' AND identifier_value=ANY($1::text[])", [ids])).rows
  // Registerläget i produktion 2026-12-21 för de berörda aktörerna.
  await db.exec(`
    INSERT INTO platform_market_actors(id,name,legal_name,org_number,country_code,status,match_status,source) VALUES
      ('${TIETO}','Tieto Sweden AB (syst.)','Tieto Sweden AB (syst.)','556052-7466','SE','active','verified','actor_registry_ui'),
      ('${DUPE}','Div3rsa AB Systemleverantör','Div3rsa AB Systemleverantör','559416-7149','SE','active','verified','actor_registry_ui'),
      ('${LEGAL}','Div3rsa AB','Div3rsa AB','559416-7149','SE','active','verified','actor_registry_ui'),
      ('${EG}','EG Sverige AB','EG Sverige AB','556164-5648','SE','active','verified','actor_registry_ui'),
      ('${SVK}','Svenska kraftnät','Svenska kraftnät','202100-4284','SE','active','verified','xml_import'),
      ('${NPE}','Nord Pool Elbas','Nord Pool Elbas',NULL,'SE','active','verified','xml_import'),
      ('${NPAB}','Nord Pool AB','Nord Pool AB','556736-1026','SE','active','verified','xml_import');
    INSERT INTO platform_actor_identifiers(actor_id,identifier_type,identifier_value,source,is_verified) VALUES
      ('${TIETO}','EdielId','92100','xml_import',true),('${TIETO}','EdielId','92190','xml_import',true),('${TIETO}','EdielId','92300','xml_import',true),
      ('${TIETO}','OrgNo','556052-7466','actor_registry_ui',true),('${TIETO}','OrgNo','97590832112','actor_registry_ui',true),
      ('${DUPE}','EdielId','92825','actor_registry_ui',true),('${DUPE}','OrgNo','559416-7149','actor_registry_ui',true),
      ('${LEGAL}','EdielId','21660','xml_import',true),
      ('${EG}','EdielId','92140','xml_import',true),('${EG}','EdielId','92900','xml_import',true),('${EG}','EdielId','94000','xml_import',true),
      ('${SVK}','EdielId','10000','xml_import',true),('${SVK}','EIC','10X1001A1001A418','xml_import',true),('${SVK}','SvKId','SVK','xml_import',true),
      ('${NPE}','EdielId','10005','xml_import',true),('${NPE}','SvKId','NPX','xml_import',true),
      ('${NPAB}','EdielId','10006','xml_import',true),('${NPAB}','SvKId','NPL','xml_import',true);
    INSERT INTO platform_actor_roles(actor_id,actor_role,role_source) VALUES
      ('${TIETO}','system_supplier','actor_registry_ui'),('${TIETO}','ESP','actor_registry_ui'),('${DUPE}','system_supplier','actor_registry_ui'),
      ('${LEGAL}','electricity_supplier','actor_registry_ui'),('${LEGAL}','energy_service_company','xml_import'),('${EG}','system_supplier','actor_registry_ui');
    INSERT INTO platform_actor_routes(actor_id,message_family,environment,communication_type,communication_address,party_id,interchange_party_id,is_verified,status,source)
      SELECT a,f,'production','SMTP','legacy-'||p||'@example.invalid',p,p,true,'active','companies_xml' FROM (VALUES
        ('${TIETO}'::uuid,'PRODAT','92300'),('${TIETO}'::uuid,'UTILTS','92300'),('${TIETO}'::uuid,'PRODAT','92100'),('${TIETO}'::uuid,'UTILTS','92100'),
        ('${LEGAL}'::uuid,'PRODAT','21660'),('${LEGAL}'::uuid,'UTILTS','21660'),
        ('${EG}'::uuid,'PRODAT','92140'),('${EG}'::uuid,'UTILTS','92140'),('${EG}'::uuid,'PRODAT','92900'),('${EG}'::uuid,'PRODAT','94000')) v(a,f,p);
    INSERT INTO public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
      VALUES ('00000000-0000-4000-8000-0000000000c1','test','${LEGAL}','EdielId','92825',now()-interval '1 day');`)
  const rows = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows
  const excluded = async () => ({
    actors: await rows('SELECT to_jsonb(a) r FROM platform_market_actors a WHERE id=ANY($1::uuid[]) ORDER BY id', [EXCLUDED]),
    identifiers: await rows('SELECT to_jsonb(i) r FROM platform_actor_identifiers i WHERE actor_id=ANY($1::uuid[]) ORDER BY id', [EXCLUDED]),
    roles: await rows('SELECT to_jsonb(r) r FROM platform_actor_roles r WHERE actor_id=ANY($1::uuid[]) ORDER BY id', [EXCLUDED]),
    routes: await rows('SELECT to_jsonb(r) r FROM platform_actor_routes r WHERE actor_id=ANY($1::uuid[]) ORDER BY id', [EXCLUDED]),
    marketRecords: await rows('SELECT count(*)::int n FROM gridex_registry_import.market_records WHERE actor_id=ANY($1::uuid[])', [EXCLUDED]),
    tenant: await rows("SELECT to_jsonb(t) r FROM tenant_actor_identifiers t WHERE identifier_value='92825'"),
  })
  const registry = async () => Object.fromEntries(await Promise.all(['platform_market_actors', 'platform_actor_identifiers', 'platform_actor_roles', 'platform_actor_routes', 'gridex_registry_import.market_records', 'gridex_registry_import.batches']
    .map(async name => [name, (await rows(`SELECT to_jsonb(t)::text r FROM ${name} t ORDER BY 1`)).map(r => r.r)])))
  const form = (mode: string, body = xml) => {
    const data = new FormData()
    data.set('actorImportFile', new File([body], 'companies (2).xml', { type: 'application/xml' }))
    data.set('format', 'xml'); data.set('importMode', mode); data.set('confirmApply', 'IMPORTERA'); data.set('syncGridOwners', 'on')
    return data
  }
  const { importPlatformActorsAction } = await import('@/app/admin/ediel/actors/actions')
  const before = await excluded()

  await importPlatformActorsAction(form('preview'))
  const previewRun = (await rows("SELECT records_seen,safe,metadata,error_log FROM platform_actor_import_runs WHERE metadata->>'mode'='preview' ORDER BY started_at DESC LIMIT 1"))[0]
  proof.previewRun = previewRun
  proof.afterPreview = await excluded()

  await importPlatformActorsAction(form('apply'))
  const applies = rpcLog.filter(call => call.name === 'ediel_apply_actor_registry_v1')
  proof.applyCalls = applies.length
  proof.applied = (applies[0].args.p_records as Row[]).map(r => ({ edielId: r.edielId, market: r.market, roles: r.roles }))
  proof.applyResult = io.audits.at(-1)
  const uiRunId = String(((proof.applyResult as Row).metadata as Row & { result: Row }).result.uiRunId)
  proof.uiRun = (await rows('SELECT records_seen,status,metadata FROM platform_actor_import_runs WHERE id=$1', [uiRunId]))[0]
  proof.run = (await rows('SELECT status,total_records,created_count,updated_count,unchanged_count,conflict_count FROM actor_registry_import_runs ORDER BY started_at DESC LIMIT 1'))[0]
  proof.afterApply = await excluded()
  proof.legalRoles = await rows('SELECT actor_role,is_active FROM platform_actor_roles WHERE actor_id=$1 ORDER BY actor_role', [LEGAL])
  proof.svk = {
    roles: (await rows("SELECT r.actor_role FROM platform_actor_roles r JOIN platform_actor_identifiers i ON i.actor_id=r.actor_id AND i.identifier_type='EdielId' AND i.identifier_value='10000' ORDER BY 1")).map(r => r.actor_role),
    record: (await rows("SELECT m.record->'roles' roles,m.record->'raw'->'originalRoles' original FROM gridex_registry_import.market_records m JOIN platform_actor_identifiers i ON i.actor_id=m.actor_id AND i.identifier_type='EdielId' AND i.identifier_value='10000'"))[0],
  }
  proof.nordPoolRoles = (await rows("SELECT i.identifier_value id,r.actor_role FROM platform_actor_roles r JOIN platform_actor_identifiers i ON i.actor_id=r.actor_id AND i.identifier_type='EdielId' AND i.identifier_value IN ('10005','10006') ORDER BY 1,2")).map(r => [r.id, r.actor_role])
  proof.notSeen = await rows('SELECT count(*)::int n FROM platform_market_actors WHERE not_seen_in_latest_import OR status<>$1', ['active'])
  proof.ownersAfterApply = io.owners.map(o => o.ediel_id).sort()

  // Upprepning: samma byte (med nätägarsynk) och samma innehåll i nya byte.
  const state = await registry()
  await importPlatformActorsAction(form('apply'))
  proof.replay = { applyCalls: rpcLog.filter(call => call.name === 'ediel_apply_actor_registry_v1').length, unchanged: JSON.stringify(await registry()) === JSON.stringify(state), action: io.audits.at(-1)?.action, owners: io.owners.length }
  await importPlatformActorsAction(form('apply', xml + '\r'))
  proof.again = { run: (await rows('SELECT created_count,updated_count,unchanged_count,conflict_count,status FROM actor_registry_import_runs ORDER BY started_at DESC LIMIT 1'))[0], excluded: await excluded(), owners: io.owners.length }
  proof.before = before
  io.db = null
}

beforeAll(async () => {
  const key = '__r443ActorRoleScopeProbe', g = globalThis as unknown as Record<string, unknown>, prior = g[key]
  const temporary = resolve('scripts', `.r443-actor-role-scope-${randomUUID()}.mjs`)
  const envKeys = ['EDIEL_PGLITE_MODULE', 'EDIEL_REGISTRY_RECORDED_TXT_UPGRADE', 'EDIEL_REGISTRY_PREREQUISITE_CONTROL', 'EDIEL_REGISTRY_LEGACY_CONTROL'], old = Object.fromEntries(envKeys.map(k => [k, process.env[k]]))
  const file = readFileSync(resolve('scripts/ediel-registry-current-actor-source-sql-regression.mjs'), 'utf8'), marker = ' console.log(`PASS ${count} bounded actual registry'
  expect(file.split(marker)).toHaveLength(2)
  g[key] = probe
  process.env.EDIEL_PGLITE_MODULE = createRequire(import.meta.url).resolve('@electric-sql/pglite')
  for (const k of envKeys.slice(1)) delete process.env[k]
  writeFileSync(temporary, file.replace(marker, ` await globalThis.${key}({db});\n` + marker))
  try { await import(/* @vite-ignore */ pathToFileURL(temporary).href) } finally { unlinkSync(temporary); if (prior === undefined) delete g[key]; else g[key] = prior; for (const k of envKeys) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k] } }
}, 180000)

describe('installerad registerägare: produktionsformat, förhandsgranskning lika med import', () => {
  it('fixturen krockar inte med regressionsskriptets egna aktörer', () => expect(proof.preexisting).toEqual([]), 30000)
  it('förhandsgranskningen har 0 konflikter och listar de 11 överhoppade raderna', () => {
    const run = proof.previewRun as Row & { metadata: { preview: Row & { importRoleScope: Row & { outOfScope: Row[] } } }; error_log: Row[] }
    expect(run).toMatchObject({ records_seen: 5 })
    // Svenska kraftnät (även systemleverantör) och Nord Pool matchar sina befintliga aktörer utan konflikt.
    expect(run.metadata.preview).toMatchObject({ recordsSeen: 5, sourceRecords: 16, conflicts: 0, newActors: 1, existingActors: 4, gridOwners: 1, electricitySuppliers: 3, routesSeen: 6 })
    // Nord Pool saknar routes i källan (som i companies (2).xml): granskningspunkt, inte konflikt, stoppar inte importen.
    expect(run.error_log.filter(issue => issue.severity === 'blocking').map(issue => [issue.issueType, (issue.metadata as Row).edielId]))
      .toEqual([['actor_registry_declared_route_source_required', '10005'], ['actor_registry_declared_route_source_required', '10006']])
    expect(run.metadata.preview.importRoleScope.outOfScope.map(r => r.edielId).sort()).toEqual(OUT_OF_SCOPE)
    expect(proof.afterPreview).toEqual(proof.before)
  }, 30000)
  it('importen skickar exakt de förhandsgranskade raderna med bara ingående roller', () => {
    expect(proof.applyCalls).toBe(1)
    expect(proof.applied).toEqual([
      { edielId: '21660', market: 'EL', roles: ['electricity_supplier'] },
      { edielId: '10000', market: 'EL', roles: ['grid_owner', 'electricity_supplier', 'balance_responsible'] },
      { edielId: '99101', market: 'EL', roles: ['electricity_supplier'] },
      { edielId: '10005', market: 'EL', roles: ['balance_responsible'] },
      { edielId: '10006', market: 'EL', roles: ['balance_responsible'] },
    ])
    const preview = (proof.previewRun as { metadata: { preview: Row } }).metadata.preview
    const run = proof.run as Row
    expect(run).toMatchObject({ status: 'completed', total_records: preview.recordsSeen, created_count: preview.newActors, conflict_count: 0 })
    expect(Number(run.updated_count) + Number(run.unchanged_count)).toBe(preview.existingActors)
    expect(proof.uiRun).toMatchObject({ records_seen: 5, status: 'completed', metadata: { mode: 'apply', importRoleScope: { outOfScopeCount: 11, narrowedCount: 3 } } })
    expect(proof.applyResult).toMatchObject({ action: 'actor_import.completed', metadata: { importRoleScope: { sourceRecords: 16, inScope: 5, outOfScopeCount: 11, narrowedCount: 3 } } })
    expect(proof.ownersAfterApply).toEqual(['10000'])
  }, 30000)
  it('befintliga aktörer utanför omfattningen ändras inte och markeras inte saknade', () => {
    expect(proof.afterApply).toEqual(proof.before)
    expect((proof.before as Row & { tenant: Row[] }).tenant).toHaveLength(1)
    expect(proof.notSeen).toEqual([{ n: 0 }])
    // Gridex EL AB behåller sin ESCO-roll i registret; importen tar inte bort roller.
    expect(proof.legalRoles).toEqual([{ actor_role: 'electricity_supplier', is_active: true }, { actor_role: 'energy_service_company', is_active: true }])
    expect(proof.svk).toEqual({ roles: ['balance_responsible', 'electricity_supplier', 'grid_owner'], record: { roles: ['grid_owner', 'electricity_supplier', 'balance_responsible'], original: ['Netowner', 'PowerSupplier', 'BalanceResponsible', 'SystemSupplier'] } })
    expect(proof.nordPoolRoles).toEqual([['10005', 'balance_responsible'], ['10006', 'balance_responsible']])
  }, 30000)
  it('upprepad import är säker: samma byte återanvänds, samma innehåll ändrar inget', () => {
    expect(proof.replay).toEqual({ applyCalls: 1, unchanged: true, action: 'actor_import.reused', owners: 1 })
    expect(proof.again).toEqual({ run: { created_count: 0, updated_count: 0, unchanged_count: 5, conflict_count: 0, status: 'completed' }, excluded: proof.before, owners: 1 })
  }, 30000)
})
