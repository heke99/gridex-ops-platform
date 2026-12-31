// masterplan: DB-01, AT-DB-01
// Runs the forwards of ediel-db01-current-native.yml on BASE56 in the order of the workflow itself: its own code is
// executed, and every statement and catalog question it gives to psql is then executed here, in that same sequence.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const BASE56 = '56e58b95518ec4d5eef210ba16ba46228afb40ac'
const GUARD = 'gridex_customer_masterdata.reject_overlapping_declaration_v1'
const DONOR = '20261129215100_reject_overlapping_ediel_customer_declarations.sql'
type Step = { kind: 'psql'; label: string; sql: string } | { kind: 'question'; sql: string; answer: string } | { kind: 'observe'; body: string | null }
type Plan = { corrected: boolean; steps: Step[]; names: string[]; receipt: Record<string, { status?: string; before_sha256?: string; after_sha256?: string }> }

const harness = String.raw`
import ast,hashlib,json,os,pathlib,re,subprocess,sys,tempfile,textwrap,types
repo=pathlib.Path.cwd();text=__import__('runpy').run_path('scripts/ediel-db01/workflow_source.py')['read'](repo)
source=textwrap.dedent(text.split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0])
definitions,stages=source.split('mode=sys.argv[1]',1)
initial=ast.parse(textwrap.dedent(text.split("python3 - <<'PY'\n",1)[1].split('\n          PY',1)[0]))
forwards,=[ast.literal_eval(n.value) for n in initial.body if isinstance(n,ast.Assign) and getattr(n.targets[0],'id','')=='current_read_manifest']
class Blobs(dict):
  # The frozen Git identity of each delivered input, read from the checked-out bytes.
  def get(self,path,default=None):
    data=(repo/path).read_bytes()
    return {'mode':'100644','git_blob_oid':hashlib.sha1(b'blob %d\0'%len(data)+data).hexdigest(),'sha256':hashlib.sha256(data).hexdigest()}
  __getitem__=get
steps=[]
with tempfile.TemporaryDirectory() as folder:
  evidence=pathlib.Path(folder)/'evidence';evidence.mkdir();path=evidence/'receipt.json'
  path.write_text(json.dumps({'checkout_sha':'0'*40,'current_database_basis':{'forwards':forwards},
    'root_source':{'blobs':{'supabase/schema.sql':{'sha256':hashlib.sha256((repo/'supabase/schema.sql').read_bytes()).hexdigest()}}}}))
  os.environ['CURRENT_ROOT']=str(repo);os.environ['GRIDEX_DB01_NATIVE_RECEIPT']=str(path)
  sys.argv=['qualify-current-guards.py','forwards'];e={};exec(definitions,e)
  e['receipt']['root_source']['blobs']=Blobs()
  key=('gridex_customer_masterdata','FUNCTION','reject_overlapping_declaration_v1()')
  root={k:v for k,v in e['expected'].items() if k[0]==key[0]}
  capture=e['blocks'](subprocess.check_output(['git','show','bf081848c841b1a5590c99a1f14ebb4c49fd70d2:supabase/schema.sql'],text=True))
  first={**root,key:capture[key]} if e['corrected_sources_schema'] else root
  additions={*e['declaration_guard_relations'],key,(key[0],'ACL','FUNCTION reject_overlapping_declaration_v1()')}
  # What a catalog observation returns at each point where the workflow makes one. The test compares it with the database.
  states=iter([{k:v for k,v in root.items() if k not in additions},first,first,root])
  def observe():
    state=next(states);steps.append({'kind':'observe','body':state.get(key)});return state,{'database':'same'}
  spec=e['current_contrl_source_spec']();bodies=iter([spec['preimage'],spec['postimage']])
  def sql(query):
    if query.endswith(' IS NULL'):steps.append({'kind':'question','sql':query,'answer':'true'});return 't'
    row={'oid':'1','metadata_sha256':'a'*64,'body_sha256':next(bodies)}
    steps.append({'kind':'question','sql':query,'answer':row['body_sha256']});return json.dumps(row)
  def run(args,**options):
    assert args[:7]==['psql',e['url'],'-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'] and args[7:8] in ([],['-f'])
    statements=options['input'].decode() if 'input' in options else pathlib.Path(args[8]).read_text()
    name=pathlib.Path(args[8]).name if 'input' not in options else pathlib.Path(options['stdout'].name).name
    if name=='current-dependency-install.private.log':
      donors=[x for x in [*[{'path':p} for p in e['sc046_dependencies']],*e['current_reader_dependencies'],e['declaration_guard_donor']]]
      name=pathlib.Path(donors[sum(1 for s in steps if s.get('dependency'))]['path']).name
      steps.append({'kind':'psql','label':name,'sql':statements,'dependency':True})
    else:steps.append({'kind':'psql','label':name,'sql':statements})
    return types.SimpleNamespace(returncode=0)
  e['observe']=observe;e['sql']=sql;e['subprocess']=types.SimpleNamespace(run=run)
  exec('mode=sys.argv[1]'+stages,e)
  receipt=json.loads(path.read_text())
print(json.dumps({'corrected':e['corrected_sources_schema'],'steps':steps,'names':sorted(e['names']),
  'receipt':{k:receipt[k] for k in ['current_reader_guard_donors','current_national_provider_status_donor','current_declaration_guard_body'] if k in receipt}}))`

const git = (path: string) => execFileSync('git', ['show', `${BASE56}:supabase/migrations/${path}`], { encoding: 'utf8', maxBuffer: 32 << 20 })
const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')

// Every psql call of the workflow is a session of its own.
async function session(db: PGlite, sql: string) {
  await db.exec(`RESET ALL; SET search_path = public, extensions; SET check_function_bodies = on; SET row_security = on`)
  await db.exec(sql)
}

// The export has neither owners nor role attributes. These are those of every real database.
async function setOwners(db: PGlite) {
  await db.exec(`ALTER ROLE gridex_ediel_retention_owner NOLOGIN NOINHERIT BYPASSRLS;
    DO $$ DECLARE f record; BEGIN
      FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname || '.' || p.proname = ANY (ARRAY[
        'gridex_ediel_retention.classification_copy_source_current_v1', 'gridex_ediel_retention.contract_copy_preparation_current_v1',
        'gridex_ediel_retention.contract_copy_preparation_intact_v1',
        'gridex_ediel_retention.contract_copy_prepared_proof_v1', 'gridex_ediel_retention.contract_copy_source_before_intake_v1',
        'gridex_ediel_retention.contract_copy_source_current_v1', 'gridex_ediel_retention.protected_copy_current_v1',
        'gridex_ediel_retention.public_content_v1', 'public.ediel_is_qualified_retention_transition_v1',
        'public.ediel_require_contract_records_available_v1', 'public.ediel_require_source_bytes_available_v1'])
      LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO gridex_ediel_retention_owner', f.signature); END LOOP; END $$;
    ALTER SCHEMA gridex_ediel_retention OWNER TO gridex_ediel_retention_owner`)
}

async function base56() {
  const db = await createFullCanonicalDatabase(BASE56)
  await setOwners(db)
  // The export has no rows either. A forward reads these two published editions.
  for (const name of ['20260930225411_ediel_source_generated_technical_expectation_plan.sql', '20260930232522_ediel_canonical_logical_ack_native_identity.sql']) {
    const text = git(name), start = text.indexOf('INSERT INTO gridex_ediel_transport.technical_expectation_editions')
    expect(start).toBeGreaterThan(0)
    await db.exec(`BEGIN; SET LOCAL session_replication_role = replica; ${text.slice(start, text.indexOf(';\n', start))}; COMMIT`)
  }
  for (const name of ['20261006231122_ediel_test_configuration_route_environment_source.sql', '20261006205324_ediel_production_all_family_smime.sql',
    '20261006210116_ediel_db01_legacy_address_containment.sql']) await session(db, migration(name))
  return db
}

const guardBody = async (db: PGlite) => ((await db.query(`SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('${GUARD}()')`)).rows[0] as { prosrc: string } | undefined)?.prosrc ?? null
const dumpBody = (definition: string | null) => definition && /\bAS (\$\w*\$)([\s\S]*?)\1;/.exec(definition)![2]
const functions = async (db: PGlite, names: string[]) => (await db.query(`
  SELECT p.oid::regprocedure::text AS name, pg_get_functiondef(p.oid) AS definition, pg_get_userbyid(p.proowner)::text AS owner,
      (SELECT string_agg(r || has_function_privilege(r, p.oid, 'EXECUTE'), ' ' ORDER BY r)
        FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'gridex_ediel_retention_owner']) r) AS access
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname || '.' || p.proname = ANY ($1) ORDER BY 1`, [names])).rows as Array<{ name: string; definition: string; owner: string; access: string }>

it('runs every forward in the order of the workflow on BASE56 and reaches the ROOT guards', async () => {
  const plan = JSON.parse(execFileSync('python3', ['-c', harness], { encoding: 'utf8', maxBuffer: 64 << 20 })) as Plan
  const labels = plan.steps.flatMap((step) => step.kind === 'psql' ? [step.label] : [])
  expect(labels.slice(-(plan.corrected ? 4 : 3))).toEqual(['current-reader-guard-donors.log', 'current-national-provider-status-donor.log', DONOR,
    ...(plan.corrected ? ['current-declaration-guard-body.private.log'] : [])])
  const db = await base56()
  try {
    const observed: Array<string | null> = []
    for (const step of plan.steps) {
      if (step.kind === 'psql') {
        try { await session(db, step.sql) } catch (error) { throw new Error(`${step.label}: ${(error as Error).message}`) }
      } else if (step.kind === 'question') {
        const answer = Object.values((await db.query(step.sql)).rows[0] as Record<string, unknown>)[0]
        expect(String(typeof answer === 'object' ? (answer as { body_sha256: string }).body_sha256 : answer)).toBe(step.answer)
      } else {
        observed.push(await guardBody(db))
        expect(observed.at(-1)).toBe(dumpBody(step.body))
      }
    }
    // Absent before its forward, then the body of that forward, and the ROOT body last.
    expect(observed).toHaveLength(plan.corrected ? 4 : 2)
    expect(observed[0]).toBeNull()
    const root = await createFullCanonicalDatabase()
    try {
      await setOwners(root)
      expect(observed.at(-1)).toBe(await guardBody(root))
      if (plan.corrected) {
        expect(observed[1]).not.toBe(observed[3])
        expect(plan.receipt.current_declaration_guard_body.status).toBe('PASS')
      }
      // The coordinator and two bodies are installed later, by the write projection of the api stage.
      const later = /^(gridex_enqueue_normal_supplier_switch_v1|ediel_project_accepted_source_state_v1|ediel_retention_lock_auth_actor_v1)\(/
      const [installed, current] = [await functions(db, plan.names), await functions(root, plan.names)]
        .map((rows) => rows.filter((row) => !later.test(row.name)).map(({ name, definition, owner, access }) => ({ name, definition, owner, access })))
      expect(installed).toEqual(current)
      expect(installed.length).toBeGreaterThan(400)
    } finally { await root.close() }
  } finally { await db.close() }
}, 300_000)
