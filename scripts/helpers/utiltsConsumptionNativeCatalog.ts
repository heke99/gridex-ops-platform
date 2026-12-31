import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { expect } from 'vitest'
import { lit, sql } from './utiltsConsumptionNativeSql'
import {
  committedDurableE66WrapperBody, committedLargeFileStep, committedMixedE66SealBody, committedOtherPeriodMeterBody, committedPatchedBody, committedPersistenceBody, committedPointDeliveryMixedBody, committedPointRequestPatch, committedSeriesChecks, committedReplacedHourPatch, committedResponseActorBody, committedSeriesOutcomePatch, committedAreaSeriesPrecisionBody, committedS01AreaPrecisionBody, committedSc046ReturnStateBody, committedSg11E66WrapperBody, committedSupplyOwnerMeterBody, committedUnrequestedFilePatch, committedWaitingReplyBody, type PersistenceCatalogReceipt,
} from './utiltsPersistenceCatalog'
import { committedLaterE66Body, committedSeriesAnswers, seriesAnswersPredecessor, committedValueMeteringBody, valueMetering } from './utiltsSeriesStepCatalog'
import { createUtiltsPersistenceCatalogFixture, nativeCatalogDiscoverySource, persistenceCatalogBodyPatches, persistenceCatalogOwners, scannerCases } from './utiltsPersistenceCatalogFixture'

export function assertUtiltsConsumptionNativeCatalog() {
  // Pure SOURCE controls also run in this existing native catalog case, with no new case identity.
  for (const [label, source, wanted] of scannerCases) {
    const view = nativeCatalogDiscoverySource(source)
    expect(view.includes('persist_series_v2'), label).toBe(wanted)
    expect(view.length, label).toBe(source.length)
    expect(view.match(/[\r\n]/g), label).toEqual(source.match(/[\r\n]/g))
  }
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const tree = execFileSync('git', ['rev-parse', `${revision}^{tree}`], { encoding: 'utf8' }).trim()
  const {
    signatures, publicEntry, ownedPersistence, ownedMetering, scopedMetering, mixedQualification, mixedSeal, durableOwners, privateE66Owners,
    laterCallers, pointDeliveryOwners, pointRequestPatches, seriesOutcomePatches, serviceEntries, baselineOwners, allowed, privateOwners, reviewedE66Calls, durableProducerNames,
  } = createUtiltsPersistenceCatalogFixture()
  const catalog = sql<PersistenceCatalogReceipt>(`WITH RECURSIVE
   app_roots AS (SELECT oid,rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','authenticator')),
   set_roles(root_oid,role_oid,path) AS (
    SELECT oid,oid,ARRAY[oid] FROM app_roots
    UNION ALL SELECT s.root_oid,m.roleid,s.path||m.roleid FROM set_roles s JOIN pg_auth_members m ON m.member=s.role_oid
     WHERE coalesce((to_jsonb(m)->>'set_option')::boolean,true) AND NOT m.roleid=ANY(s.path)),
   effective_roles AS (SELECT DISTINCT root_oid,role_oid FROM set_roles),
   private_targets AS (SELECT to_regprocedure(signature)::oid AS oid,signature FROM unnest(ARRAY[${privateOwners.map(lit).join(',')}]) signature),
   reverse_dependants(target_oid,target,class_oid,object_oid,sub_id,kind,path) AS (
    SELECT t.oid,t.signature,d.classid,d.objid,d.objsubid,d.deptype,ARRAY[d.classid::text||':'||d.objid::text||':'||d.objsubid::text]
     FROM private_targets t JOIN pg_depend d ON d.refclassid='pg_proc'::regclass AND d.refobjid=t.oid
    UNION ALL SELECT r.target_oid,r.target,d.classid,d.objid,d.objsubid,d.deptype,r.path||(d.classid::text||':'||d.objid::text||':'||d.objsubid::text)
     FROM reverse_dependants r JOIN pg_depend d ON d.refclassid=r.class_oid AND d.refobjid=r.object_oid AND d.refobjsubid=r.sub_id
     WHERE NOT (d.classid::text||':'||d.objid::text||':'||d.objsubid::text)=ANY(r.path)),
   installed_functions AS (SELECT p.*,n.nspname,l.lanname,
     format('%I.%I(%s)',n.nspname,p.proname,regexp_replace(oidvectortypes(p.proargtypes),',\\s*',',','g')) AS signature
     FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
     WHERE n.nspname IN ('public','graphql_public') OR n.nspname LIKE 'gridex\\_%' ESCAPE '\\')
   SELECT jsonb_build_object(
    'serverVersion',version(),'serverVersionNumber',current_setting('server_version_num'),'database',current_database(),'capturedAt',clock_timestamp(),
    'databaseIdentity',jsonb_build_object('systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),
      'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'serverAddress',inet_server_addr()::text,
      'serverPort',inet_server_port(),'postmasterStartedAt',to_char(pg_postmaster_start_time() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
    'roles',(SELECT jsonb_agg(jsonb_build_object('root',a.rolname,'effectiveRole',r.rolname,'superuser',r.rolsuper,'createRole',r.rolcreaterole,
      'inheritedPrivileges',pg_has_role(a.oid,r.oid,'USAGE'),'setRoleAllowed',pg_has_role(a.oid,r.oid,'SET'),'setRolePath',(SELECT jsonb_agg(x.rolname ORDER BY v.ordinality)
       FROM unnest(s.path) WITH ORDINALITY v(oid,ordinality) JOIN pg_roles x ON x.oid=v.oid)) ORDER BY a.rolname,r.rolname)
      FROM set_roles s JOIN app_roots a ON a.oid=s.root_oid JOIN pg_roles r ON r.oid=s.role_oid),
    'roleMemberships',(SELECT coalesce(jsonb_agg(to_jsonb(m)||jsonb_build_object('roleName',r.rolname,'memberName',u.rolname) ORDER BY r.rolname,u.rolname),'[]'::jsonb)
      FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid JOIN pg_roles u ON u.oid=m.member),
    'functions',(SELECT coalesce(jsonb_agg(jsonb_build_object('oid',p.oid::bigint,'signature',p.signature,'name',p.proname,'schema',p.nspname,
      'owner',pg_get_userbyid(p.proowner),'language',p.lanname,'securityDefiner',p.prosecdef,'kind',p.prokind,'config',p.proconfig,
      'argumentNames',p.proargnames,'identityArguments',pg_get_function_identity_arguments(p.oid),'returnType',format_type(p.prorettype,NULL),
      'defaultCount',p.pronargdefaults,'defaults',pg_get_expr(p.proargdefaults,0),
      'source',p.prosrc,'definition',CASE WHEN p.prokind='a' THEN NULL ELSE pg_get_functiondef(p.oid) END,
      'aggregate',(SELECT to_jsonb(a) FROM pg_aggregate a WHERE a.aggfnoid=p.oid),
      'publicExecute',EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE'),
      'acl',(SELECT jsonb_agg(jsonb_build_object('grantee',CASE WHEN acl.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(acl.grantee) END,
       'privilege',acl.privilege_type,'grantable',acl.is_grantable) ORDER BY acl.grantee,acl.privilege_type)
       FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl)) ORDER BY p.signature),'[]'::jsonb) FROM installed_functions p),
    'roleMatrix',(SELECT coalesce(jsonb_agg(jsonb_build_object('root',a.rolname,'effectiveRole',r.rolname,'signature',p.signature,
      'execute',has_function_privilege(r.oid,p.oid,'EXECUTE'),'schemaUsage',has_schema_privilege(r.oid,p.pronamespace,'USAGE')) ORDER BY a.rolname,r.rolname,p.signature),'[]'::jsonb)
      FROM effective_roles s JOIN app_roots a ON a.oid=s.root_oid JOIN pg_roles r ON r.oid=s.role_oid CROSS JOIN installed_functions p),
    'dependencies',(SELECT coalesce(jsonb_agg(jsonb_build_object('targetOid',r.target_oid,'target',r.target,'classOid',r.class_oid,'objectOid',r.object_oid,
      'subId',r.sub_id,'kind',r.kind,'description',pg_describe_object(r.class_oid,r.object_oid,r.sub_id),'functionSignature',p.signature,'path',r.path)
      ORDER BY r.target,r.path),'[]'::jsonb) FROM reverse_dependants r LEFT JOIN installed_functions p ON r.class_oid='pg_proc'::regclass AND p.oid=r.object_oid),
    'triggers',(SELECT coalesce(jsonb_agg(jsonb_build_object('table',n.nspname||'.'||c.relname,'name',t.tgname,'enabled',t.tgenabled,
      'functionOid',t.tgfoid,'function',p.signature,'definition',pg_get_triggerdef(t.oid)) ORDER BY n.nspname,c.relname,t.tgname),'[]'::jsonb)
      FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN installed_functions p ON p.oid=t.tgfoid WHERE NOT t.tgisinternal),
    'policies',(SELECT coalesce(jsonb_agg(jsonb_build_object('table',n.nspname||'.'||c.relname,'name',p.polname,'command',p.polcmd,'roles',p.polroles,
      'using',pg_get_expr(p.polqual,p.polrelid),'check',pg_get_expr(p.polwithcheck,p.polrelid)) ORDER BY n.nspname,c.relname,p.polname),'[]'::jsonb)
      FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' OR n.nspname LIKE 'gridex\\_%' ESCAPE '\\'),
    'migrations',(SELECT jsonb_agg(jsonb_build_object('version',version,'name',name) ORDER BY version) FROM supabase_migrations.schema_migrations));`, 64_000_000)
  const actual = new Map(catalog.functions.map(fn => [fn.signature, fn]))
  const expected = persistenceCatalogOwners.map(([signature, migration, functionName, manifest]) => {
    const committed = committedPersistenceBody(revision, migration, functionName, manifest)
    const patch = persistenceCatalogBodyPatches[signature]
    const s01Precision=signature==='gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)'
    const installed = signature === publicEntry ? committedSc046ReturnStateBody(revision, committed)
      : s01Precision ? committedAreaSeriesPrecisionBody(revision,committedS01AreaPrecisionBody(revision,committed))
      : patch ? patch.reduce((base, [patchMigration, block]) => committedPatchedBody(revision, base, patchMigration, block), committed) : committed
    return { signature, migration: signature === publicEntry ? '20261013141048_ediel_sc046_persistence_return_state_cb17b044.sql'
      : s01Precision ? '20270120222000_ediel_settlement_area_series.sql' : patch ? patch[patch.length - 1][0] : migration, ...installed }
  })
  // Cutover moved the complete SC046 body into the private writer. The public
  // wrapper retained its ABI and later gained the SG11 compatibility guard.
  // Both expected bodies come from the committed sources.
  const predecessorBody = expected[0]
  const durableWrapper = committedDurableE66WrapperBody(revision, predecessorBody.body)
  const installedOwners = [
    { signature: publicEntry, ...committedResponseActorBody(revision, publicEntry, committedSg11E66WrapperBody(revision, durableWrapper.body).body) },
    { signature: ownedPersistence, ...committedResponseActorBody(revision, ownedPersistence, predecessorBody.body) },
    ...expected.slice(1),
  ].map(owner => ({ ...owner, body: committedSeriesChecks(revision, owner.signature).apply(owner.body) }))
  // Conservative named-call discovery supplies the late-bound callsite review.
  // It neither parses PL/pgSQL nor proves dynamically assembled SQL absent.
  const privateNames = privateOwners.map(signature => signature.slice(signature.indexOf('.') + 1, signature.indexOf('(')))
  for (const name of privateNames) for (const [label, source, wanted] of scannerCases) {
    const input = source.replaceAll('persist_series_v2', name), view = nativeCatalogDiscoverySource(input)
    expect(view.includes(name), label).toBe(wanted)
    expect(view.length, label).toBe(input.length)
    expect(view.match(/[\r\n]/g), label).toEqual(input.match(/[\r\n]/g))
    expect(nativeCatalogDiscoverySource(view), label).toBe(view)
    if (/^(unclosed|ordinary backslash)/.test(label)) for (const prefix of ['', `/* ${name} */ SELECT 1;\r\n`, `-- ${name}\r\n`]) {
      expect(nativeCatalogDiscoverySource(prefix + input), label).toBe(prefix + input)
    }
  }
  const observedPrivateCalls = new Map(catalog.functions.map(fn => {
    const discoverySource = nativeCatalogDiscoverySource(fn.source)
    return [fn.signature, privateNames.filter(name => discoverySource.includes(name))] as const
  }).filter(([, callees]) => callees.length > 0))
  const dynamicDefinitions = catalog.functions.filter(fn => fn.language === 'plpgsql' && /\bEXECUTE\b/i.test(fn.source))
  const preupgradePath = process.env.GRIDEX_UTILTS_PREUPGRADE_CATALOG_PATH
  const before = preupgradePath ? JSON.parse(readFileSync(preupgradePath, 'utf8')) as {
    format: string; codeSha: string; codeTree: string; beforeMigrationVersion: string; predecessorSignature: string;
    oldPublic6Oid: number; sourceHash: string; serverVersionNumber: string; databaseIdentity: PersistenceCatalogReceipt['databaseIdentity'];
  } : null
  const databasePhase = process.env.GRIDEX_NATIVE_DATABASE_PHASE
  const predecessor = actual.get(signatures[2])
  // The renamed owner kept its body from before the upgrade until 20270120673101 patched it in place.
  const preservedBody = committedSeriesChecks(revision, signatures[2]).predecessor(predecessor?.source ?? '')
  const databaseIdentityKeys = ['systemIdentifier', 'databaseOid', 'serverAddress', 'serverPort', 'postmasterStartedAt'] as const
  const beforeMatches = before !== null && before.format === 'gridex_utilts_pre_actor_catalog_v1'
    && before.codeSha === revision && before.codeTree === tree && before.beforeMigrationVersion === '20261001110500'
    && before.predecessorSignature === 'public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb)'
    && Number.isSafeInteger(before.oldPublic6Oid) && before.oldPublic6Oid > 0 && before.oldPublic6Oid === predecessor?.oid
    && before.sourceHash === createHash('sha256').update(preservedBody).digest('hex')
    && before.serverVersionNumber === catalog.serverVersionNumber
    && databaseIdentityKeys.every(key => before.databaseIdentity?.[key] === catalog.databaseIdentity[key])
  const receiptPath = process.env.GRIDEX_UTILTS_CATALOG_RECEIPT_PATH || `/tmp/gridex-utilts-catalog-${revision}.json`
  const receipt = { format: 'gridex_utilts_native_catalog_v1', codeSha: revision, codeTree: tree,     databasePhase: databasePhase || 'not_declared',     oldPublic6Absent: !actual.has('public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb)'),     observedPreservedOld6Oid: actual.get(signatures[2])?.oid ?? null, preupgradeOld6Oid: before?.oldPublic6Oid ?? null,     preActorCatalog: before, preActorCatalogHash: preupgradePath ? createHash('sha256').update(readFileSync(preupgradePath)).digest('hex') : null,     oidPreservationCompared: beforeMatches,     expectedOwners: installedOwners.map(({ body, ...source }) => ({ ...source, bodyHash: createHash('sha256').update(body).digest('hex') })),     namedCallsites: [...observedPrivateCalls.keys()], dynamicDefinitions: dynamicDefinitions.map(fn => fn.signature),     limitations: ['pg_depend does not record calls in string bodies or dynamically assembled SQL.',       'Named-call discovery rejects unreviewed literal producer paths; it is not a PL/pgSQL parser or proof about computed identifiers.',       'All installed public/gridex callable definitions, effective ACLs, triggers and policies are retained for separate source/phase review.',       'OID preservation across upgrade requires the genuine pre-upgrade OID receipt.'], catalog }
  writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 })
  console.info('EDIEL_UTILTS_NATIVE_CATALOG', JSON.stringify({ codeSha: revision, codeTree: tree, receiptPath,     receiptHash: createHash('sha256').update(readFileSync(receiptPath)).digest('hex'),     predecessorOid: receipt.observedPreservedOld6Oid, public7Oid: actual.get(publicEntry)?.oid,     functionCount: catalog.functions.length, effectiveRoleCount: catalog.roles.length, dependencyCount: catalog.dependencies.length,     oidPreservationCompared: receipt.oidPreservationCompared, dynamicDefinitionCount: dynamicDefinitions.length }))
  expect(catalog.roles.map(role => role.root)).toEqual(expect.arrayContaining(['anon', 'authenticated', 'service_role', 'authenticator']))
  expect(['clean', 'upgrade'], 'declare the actual native database phase').toContain(databasePhase)
  if (databasePhase === 'upgrade') expect(before, 'upgrade qualification requires the genuine pre110500 catalog receipt').not.toBeNull()
  if (before) {
    expect(before.format).toBe('gridex_utilts_pre_actor_catalog_v1')
    expect(before.codeSha).toBe(revision)
    expect(before.codeTree).toBe(tree)
    expect(before.beforeMigrationVersion).toBe('20261001110500')
    expect(before.predecessorSignature).toBe('public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb)')
    expect(Number.isSafeInteger(before.oldPublic6Oid) && before.oldPublic6Oid > 0).toBe(true)
    expect(before.serverVersionNumber).toBe(catalog.serverVersionNumber)
    expect(before.databaseIdentity).toEqual(catalog.databaseIdentity)
    expect(before.sourceHash).toBe(createHash('sha256').update(preservedBody).digest('hex'))
  }
  expect(catalog.functions.length).toBeGreaterThan(signatures.length)
  expect(receipt.oldPublic6Absent).toBe(true)
  for (const signature of allowed) expect(actual.get(signature)?.oid, signature).toBeGreaterThan(0)
  expect(new Set([...allowed].map(signature => actual.get(signature)!.oid)).size).toBe(allowed.size)
  for (const owner of installedOwners) {
    const fn = actual.get(owner.signature)
    expect(fn, owner.signature).toBeDefined()
    expect(fn!.source, owner.signature).toBe(committedSeriesAnswers(revision, owner.signature, owner.body, fn))
    expect(fn!.kind, owner.signature).toBe('f')
    expect(fn!.language, owner.signature).toBe('plpgsql')
    expect(fn!.securityDefiner, owner.signature).toBe(owner.signature !== 'public.gridex_persist_utilts_transactions_v1(uuid,text,uuid,text,jsonb)')
    expect(fn!.owner, owner.signature).toBe(actual.get(publicEntry)!.owner)
    expect(fn!.publicExecute, owner.signature).toBe(false)
    expect(fn!.config, owner.signature).toContain(owner.signature.includes('persist_series_legacy_v1') || owner.signature.includes('persist_series_v2')
      || owner.signature.includes('persist_consumption_before_precision_v1') ? 'search_path=pg_catalog, public, extensions' : 'search_path=pg_catalog')
    expect(fn!.config!.every(setting => setting.startsWith('search_path=') || setting.toLowerCase() === 'timezone=utc'), owner.signature).toBe(true)
  }
  for (const signature of durableOwners) {
    const fn = actual.get(signature)!
    expect(fn.owner, signature).toBe(actual.get(publicEntry)!.owner)
    expect(fn.securityDefiner, signature).toBe(true)
    expect(fn.acl, signature).toEqual([{ grantee: fn.owner, privilege: 'EXECUTE', grantable: false }])
  }
  for (const [signature, migration, , manifest] of laterCallers) {
    const fn = actual.get(signature)!
    const { body } = committedPersistenceBody(revision, migration, signature.split('(')[0],
      manifest ?? 'migration-history-manifest.additions.json')
    const settled = signature === mixedSeal ? committedMixedE66SealBody(revision, body)
      : signature === mixedQualification ? committedPointDeliveryMixedBody(revision, body)
      : signature === scopedMetering ? committedUnrequestedFilePatch(revision, signature).apply(committedOtherPeriodMeterBody(revision, signature,
        committedSupplyOwnerMeterBody(revision, committedResponseActorBody(revision, signature, body).body).body)) : body
    const requested = pointRequestPatches.includes(signature) ? committedPointRequestPatch(revision, signature).apply(settled) : settled
    const installed = committedLargeFileStep(revision, signature, committedWaitingReplyBody(revision, signature, seriesOutcomePatches.includes(signature)
      ? committedSeriesOutcomePatch(revision, signature).apply(requested) : requested))
    const checks = committedSeriesChecks(revision, signature)
    if (signature === scopedMetering) {
      const value = actual.get(valueMetering)!
      expect(value.source, valueMetering).toBe(committedLaterE66Body(revision, valueMetering, committedValueMeteringBody(revision, signature, checks.apply(installed.body), value)))
      expect(value.owner, valueMetering).toBe(fn.owner)
      expect(value.securityDefiner, valueMetering).toBe(false)
      expect(value.config, valueMetering).toEqual(fn.config)
      expect(value.acl, valueMetering).toEqual([{ grantee: fn.owner, privilege: 'EXECUTE', grantable: false }])
    }
    expect(fn.source, signature).toBe(committedSeriesAnswers(revision, signature, checks.apply(installed.body), fn))
    expect(fn.owner, signature).toBe(actual.get(publicEntry)!.owner)
    expect(fn.securityDefiner, signature).toBe(serviceEntries.has(signature) || signature === ownedMetering)
    if (signature.startsWith('public.gridex_commit_e66_point_delivery_v1(')) expect(fn.config, signature).toEqual(checks.config(installed.config))
    const acl = [{ grantee: fn.owner, privilege: 'EXECUTE', grantable: false }]
    if (serviceEntries.has(signature)) acl.push({ grantee: 'service_role', privilege: 'EXECUTE', grantable: false })
    expect(fn.acl, signature).toEqual(acl)
  }
  for (const [signature, migration] of pointDeliveryOwners) {
    const fn = actual.get(signature)!
    const body = committedUnrequestedFilePatch(revision, signature).apply(
      committedPersistenceBody(revision, migration, signature.split('(')[0], 'migration-history-manifest.additions.json').body)
    const installed = committedLargeFileStep(revision, signature, committedWaitingReplyBody(revision, signature,
      seriesOutcomePatches.includes(signature) ? committedSeriesOutcomePatch(revision, signature).apply(body) : body))
    const checks = committedSeriesChecks(revision, signature)
    expect(fn.source, signature).toBe(committedLaterE66Body(revision, signature, committedSeriesAnswers(revision, signature, checks.apply(installed.body), fn)))
    expect(fn.owner, signature).toBe(actual.get(publicEntry)!.owner)
    expect(fn.securityDefiner, signature).toBe(serviceEntries.has(signature) || ['close_delivery_failure_v1', 'close_reply_failure_v1'].includes(fn.name))
    expect(fn.config, signature).toContain('search_path=pg_catalog')
    expect(fn.config!.filter(setting => /^(statement|lock)_timeout=/.test(setting)), signature).toEqual(checks.config(installed.config.slice(1)))
    const plan = fn.config!.filter(setting => setting.startsWith('enable_'))
    expect(plan, signature).toEqual(signature === 'gridex_e66_intake.newer_period_owns_hour_v1(uuid,uuid)' ? ['enable_mergejoin=off'] : [])
    expect(fn.config!.every(setting => setting.startsWith('search_path=') || /^(statement|lock)_timeout=/.test(setting) || setting.toLowerCase() === 'timezone=utc' || plan.includes(setting)), signature).toBe(true)
    const acl = [{ grantee: fn.owner, privilege: 'EXECUTE', grantable: false }]
    if (serviceEntries.has(signature)) acl.push({ grantee: 'service_role', privilege: 'EXECUTE', grantable: false })
    expect(fn.acl, signature).toEqual(acl)
  }
  for (const signature of pointRequestPatches) {
    const fn = catalog.functions.find(row => row.signature === signature)!
    const patch = committedPointRequestPatch(revision, signature)
    const source = seriesAnswersPredecessor(revision, signature, fn.source)
    const settled = signature.startsWith('public.gridex_sync_current_e66_request_v1(')
      ? committedReplacedHourPatch(revision, signature).predecessor(committedUnrequestedFilePatch(revision, signature).predecessor(source)) : seriesOutcomePatches.includes(signature)
      ? committedSeriesOutcomePatch(revision, signature).predecessor(source) : source
    expect(patch.apply(patch.predecessor(settled)), signature).toBe(settled)
    expect(fn.owner, signature).toBe(actual.get(publicEntry)!.owner)
    expect(fn.securityDefiner, signature).toBe(signature.startsWith('public.'))
    expect(fn.config, signature).toContain('search_path=pg_catalog')
    expect(fn.config!.every(setting => setting.startsWith('search_path=') || setting.toLowerCase() === 'timezone=utc'), signature).toBe(true)
    const acl = [{ grantee: fn.owner, privilege: 'EXECUTE', grantable: false }]
    if (signature.startsWith('public.')) acl.push({ grantee: 'service_role', privilege: 'EXECUTE', grantable: false })
    expect(fn.acl, signature).toEqual(acl)
  }
  expect(actual.get(publicEntry)!.argumentNames).toEqual(['p_company_id', 'p_environment', 'p_source_message_id', 'p_message_code', 'p_raw_payload', 'p_transactions', 'p_actor_user_id'])
  expect(actual.get(publicEntry)!.defaultCount).toBe(1)
  expect(actual.get(publicEntry)!.defaults).toBe('NULL::uuid')
  for (const role of catalog.roles) {
    expect(role.setRoleAllowed, `${role.root}→${role.effectiveRole}: actual PostgreSQL SET privilege`).toBe(true)
    expect(role.superuser, `${role.root}→${role.effectiveRole}`).toBe(false)
    expect(role.createRole, `${role.root}→${role.effectiveRole}`).toBe(false)
    expect(role.effectiveRole, `${role.root} must not SET ROLE to a storage owner`).not.toBe(actual.get(publicEntry)!.owner)
    if (role.root === 'anon' || role.root === 'authenticated') expect(role.effectiveRole).not.toBe('service_role')
  }
  for (const row of catalog.roleMatrix.filter(row => allowed.has(row.signature))) {
    const permitted = serviceEntries.has(row.signature) && row.effectiveRole === 'service_role' && (row.root === 'service_role' || row.root === 'authenticator')
    expect(row.execute, `${row.root}→${row.effectiveRole}:${row.signature}`).toBe(permitted)
    if (privateE66Owners.includes(row.signature)) {
      expect(row.schemaUsage, `${row.root}→${row.effectiveRole}:${row.signature}`).toBe(false)
    }
  }
  for (const dependency of catalog.dependencies) {
    expect(dependency.functionSignature, `unreviewed tracked dependant: ${dependency.description}`).not.toBeNull()
    const caller = dependency.functionSignature!
    const targetName = dependency.target.slice(dependency.target.indexOf('.') + 1, dependency.target.indexOf('('))
    const reviewed = reviewedE66Calls.get(caller)
    const permitted = reviewed ? reviewed.includes(targetName)
      : baselineOwners.has(caller) && !privateE66Owners.includes(dependency.target)
    expect(permitted, `unreviewed tracked dependant: ${dependency.description}`).toBe(true)
  }
  for (const [signature, callees] of reviewedE66Calls) {
    expect(observedPrivateCalls.get(signature), `reviewed E66 caller: ${signature}`).toEqual(callees)
  }
  for (const [signature, callees] of observedPrivateCalls) {
    if (reviewedE66Calls.has(signature)) continue
    expect(baselineOwners.has(signature), `unreviewed late-bound named producer: ${signature}`).toBe(true)
    expect(callees.some(callee => durableProducerNames.includes(callee)), `unreviewed durable producer: ${signature}`).toBe(false)
  }
  if (before) {
    expect(actual.get(signatures[2])!.oid, 'renamed predecessor must preserve the genuine pre-upgrade public6 OID').toBe(before.oldPublic6Oid)
    expect(receipt.oidPreservationCompared).toBe(true)
  }
}

/** The metering writer returns one metering_values row. PostgREST sends no value as that row with every field empty. */
export function expectEmptyMeteringRow(result: { data: unknown; error: unknown }) {
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({ id: null, company_id: null, quantity: null })
  expect(Object.values(result.data as Record<string, unknown>).filter(value => value !== null)).toEqual([])
}
