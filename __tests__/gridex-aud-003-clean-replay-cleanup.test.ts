/** Real shell/provenance and disposable files; external stack/SQL commands are
 * confined stand-ins. No Docker, database or network is invoked. */
import {afterEach,expect,it,vi} from 'vitest'
import {chmodSync,copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs'
import {execFileSync,spawnSync} from 'node:child_process'
import {join,dirname,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'

// A full fixture copies every migration, which takes seconds on a slow machine.
vi.setConfig({testTimeout:60_000})
const repo=resolve(__dirname,'..'),script='scripts/gridex-aud-003-clean-replay.sh'
const temps:string[]=[]
const python=execFileSync('/bin/sh',['-c','command -v python3'],{encoding:'utf8'}).trim()
const inputs=[
 script,'scripts/gridex-aud-003-schema-fingerprint.sql','scripts/gridex-aud-003-foundation-order.json',
 'scripts/gridex-aud-003-noncanonical-artifacts.json','scripts/gridex-aud-003-main-ledger.json',
 'scripts/migration-history-manifest.json','scripts/migration-history-manifest.additions.json',
 'scripts/migration-history-manifest.runtime.additions.json','scripts/gridex-aud-003-legacy-foundation.json',
 'scripts/gridex-aud-003-legacy-foundation.additions.json',
 'supabase/bootstrap/20260824_powers_of_attorney_legal_bundle_version_document_prerequisite.sql',
 'supabase/bootstrap/20260902_inbound_email_dedupe_replay_prerequisite.sql',
 'supabase/bootstrap/20260902_inbound_ediel_pipeline_replay_prerequisite.sql',
 'supabase/bootstrap/20260902_grid_owner_name_key_replay_prerequisite.sql',
 'supabase/bootstrap/20260902_white_label_admin_membership_hygiene_replay_shim.sql',
 'scripts/sql/gridex-local-storage-owner-bootstrap.sql',
]
// Version discovery is a finite CLI identity port; operational calls keep their original trace.
const supabaseVersionPort="if [[ \"$1\" == --version ]]; then printf '2.101.0\\n'; exit 0; fi\n"
const quote=(v:string)=>"'" + v.replaceAll("'","'\\''") + "'"
function copy(root:string,relative:string){const target=join(root,relative);mkdirSync(dirname(target),{recursive:true});copyFileSync(join(repo,relative),target)}
function executable(path:string,body:string){writeFileSync(path,'#!/bin/bash\nset -eu\n'+body);chmodSync(path,0o755)}
function fixture(full=false,externalDatabaseUrl=""){
 const root=mkdtempSync(join(tmpdir(),'gridex-replay-cleanup-'));temps.push(root)
 for(const input of inputs)copy(root,input)
 if(externalDatabaseUrl){
  copy(root,'scripts/gridex-clean-replay-external-preflight.py')
  copy(root,'scripts/sql/gridex-supabase-compatible-bootstrap.sql')
 }
 if(full){
  const tracked=execFileSync('git',['ls-files','-z','--','supabase'],{cwd:repo,encoding:'utf8'}).split('\0').filter(Boolean)
  for(const path of tracked)if(path.startsWith('supabase/migrations/')||path.startsWith('supabase/bootstrap/')||path==='supabase/config.toml')copy(root,path)
 }
 const migrations=join(root,'supabase/migrations');mkdirSync(migrations,{recursive:true})
 if(!full){writeFileSync(join(migrations,'001.sql'),'-- ORIGINAL ONE\n');writeFileSync(join(migrations,'002.sql'),'-- ORIGINAL TWO\n');chmodSync(join(migrations,'001.sql'),0o640)}
 writeFileSync(join(migrations,'keep.txt'),'NON-SQL SOURCE MUST SURVIVE\n');chmodSync(join(migrations,'keep.txt'),0o600)
 const seed=join(root,'supabase/seed.sql');writeFileSync(seed,'-- ORIGINAL SEED\nselect 42;\n');chmodSync(seed,0o640)
 const bin=join(root,'bin'),trace=join(root,'trace.txt');mkdirSync(bin)
 for(const name of ['dirname','mktemp','mkdir','rm','mv','sha256sum','awk'])symlinkSync('/usr/bin/'+name,join(bin,name))
 symlinkSync(python,join(bin,'python3'));symlinkSync('/usr/bin/cp',join(bin,'cp'))
 executable(join(bin,'supabase'),supabaseVersionPort+"printf 'supabase:%s\\n' \"$1\" >> "+quote(trace)+"\nif [[ \"$1\" == start ]]; then exit 71; fi\n")
 executable(join(bin,'psql'),"printf 'psql\\n' >> "+quote(trace)+"\nexit 86\n")
 const run=()=>spawnSync('/bin/bash',[join(root,script)],{cwd:root,encoding:'utf8',timeout:30_000,env:{...process.env,PATH:bin,GRIDEX_REPLAY_DB_URL:externalDatabaseUrl,TMPDIR:root}})
 const calls=()=>existsSync(trace)?readFileSync(trace,'utf8').trim().split('\n'):[]
 return {root,migrations,seed,bin,trace,run,calls}
}
function snapshot(f:ReturnType<typeof fixture>){
 const files=readdirSync(f.migrations).sort().map(name=>{const p=join(f.migrations,name);return {name,mode:statSync(p).mode&0o777,sha:createHash('sha256').update(readFileSync(p)).digest('hex')}})
 return {files,seed:readFileSync(f.seed).toString('hex'),seedMode:statSync(f.seed).mode&0o777}
}
function preservedFailure(f:ReturnType<typeof fixture>,before:ReturnType<typeof snapshot>){
 const result=f.run();expect(result.error).toBeUndefined();expect(result.status).not.toBe(0);expect(snapshot(f)).toEqual(before);return result
}
afterEach(()=>{for(const root of temps.splice(0))rmSync(root,{recursive:true,force:true})})

it('missing psql preserves every original file and never stops an unstarted stack',()=>{
 const f=fixture(),before=snapshot(f);rmSync(join(f.bin,'psql'))
 preservedFailure(f,before);expect(f.calls()).toEqual([])
})
it.each(['missing provenance','changed bootstrap checksum'] as const)('%s preserves originals without stopping a stack',kind=>{
 const f=fixture(),before=snapshot(f)
 if(kind==='missing provenance')rmSync(join(f.root,'scripts/gridex-aud-003-schema-fingerprint.sql'))
 else writeFileSync(join(f.root,inputs[10]),'-- wrong bootstrap source\n')
 const result=preservedFailure(f,before);expect(result.stderr).toContain(kind==='missing provenance'?'missing replay provenance input':'checksum drift');expect(f.calls()).toEqual([])
})
it.each(['migrations','seed'] as const)('partial %s backup never replaces the original source with an incomplete copy',part=>{
 const f=fixture(),before=snapshot(f);rmSync(join(f.bin,'cp'))
 const source=part==='migrations'?f.migrations+'/.':f.seed
 const partial=part==='migrations'?'/usr/bin/cp '+quote(join(f.migrations,'001.sql'))+' "$last/"':'printf PARTIAL > "$last"'
 executable(join(f.bin,'cp'),'last=""\nfor arg in "$@"; do last="$arg"; done\nfor arg in "$@"; do\n if [[ "$arg" == '+quote(source)+' ]]; then\n '+partial+'\n exit 77\n fi\ndone\nexec /usr/bin/cp "$@"\n')
 preservedFailure(f,before);expect(f.calls()).toEqual([])
})
it('actual provenance failure after staging restores complete backups without stopping an unstarted stack',()=>{
 const f=fixture(),before=snapshot(f);writeFileSync(join(f.root,'scripts/gridex-aud-003-foundation-order.json'),'{"foundation":[]}\n')
 const result=preservedFailure(f,before);expect(result.stderr).toContain('canonical foundation order is empty');expect(f.calls()).toEqual([])
})
it.each(['present','absent'] as const)('a failed local start restores sources and the %s PostgreSQL pin and stops its attempted stack',pinState=>{
 const f=fixture(true),pin=join(f.root,'supabase/.temp/postgres-version');mkdirSync(dirname(pin),{recursive:true})
 if(pinState==='present'){writeFileSync(pin,'ORIGINAL IMAGE PIN\n');chmodSync(pin,0o640)}
 const before=snapshot(f);preservedFailure(f,before)
 expect(f.calls()).toEqual(['supabase:start','supabase:stop'])
 if(pinState==='present'){expect(readFileSync(pin,'utf8')).toBe('ORIGINAL IMAGE PIN\n');expect(statSync(pin).mode&0o777).toBe(0o640)}else expect(existsSync(pin)).toBe(false)
})
it('first SQL failure after successful local start restores originals and stops only that attempted stack',()=>{
 const f=fixture(true),before=snapshot(f)
 executable(join(f.bin,'supabase'),supabaseVersionPort+"printf 'supabase:%s\\n' \"$1\" >> "+quote(f.trace)+"\n")
 const result=preservedFailure(f,before);expect(result.status).toBe(86);expect(f.calls()).toEqual(['supabase:start','psql','supabase:stop']);expect(existsSync(join(f.root,'supabase/.temp/postgres-version'))).toBe(false)
})

// Stand-in CLI: attempt n prints file n and fails, unless that file is missing.
function startFailures(f:ReturnType<typeof fixture>,outputs:string[],stopExit=0){
 copy(f.root,'scripts/gridex-redact-native-evidence.py')
 // The waits are tested as source text; the runs below do not sleep.
 const target=join(f.root,script),source=readFileSync(target,'utf8');expect(source.split('RETRY_WAITS = (5, 15)')).toHaveLength(2)
 writeFileSync(target,source.replace('RETRY_WAITS = (5, 15)','RETRY_WAITS = (0, 0)'))
 outputs.forEach((text,i)=>writeFileSync(join(f.root,'start-'+(i+1)),text))
 symlinkSync('/usr/bin/cat',join(f.bin,'cat'));symlinkSync('/usr/bin/readlink',join(f.bin,'readlink'))
 executable(join(f.bin,'supabase'),supabaseVersionPort+"printf 'supabase:%s\\n' \"$1\" >> "+quote(f.trace)+`
if [[ "$1" == stop ]]; then exit ${stopExit}; fi
n=0; while IFS= read -r line; do if [[ "$line" == supabase:start ]]; then n=$((n+1)); fi; done < ${quote(f.trace)}
if [[ -f ${quote(f.root)}/start-$n ]]; then cat ${quote(f.root)}/start-$n >&2; exit 1; fi
`)
 const temp=join(f.root,'runner'),summary=join(f.root,'summary.md'),log=join(temp,'private-replay.log');mkdirSync(temp)
 // The same form as the native workflows: sourced, with all output in a private file.
 const run=()=>spawnSync('/bin/bash',['-c','set -euo pipefail\nsource '+script+' > "$RUNNER_TEMP/private-replay.log" 2>&1\necho CONTINUED'],{cwd:f.root,encoding:'utf8',timeout:60_000,
  env:{...process.env,PATH:f.bin,GRIDEX_REPLAY_DB_URL:'',TMPDIR:f.root,RUNNER_TEMP:temp,GITHUB_STEP_SUMMARY:summary}})
 const read=(path:string)=>existsSync(path)?readFileSync(path,'utf8'):''
 return {run,log:()=>read(log),summary:()=>read(summary),reason:()=>read(join(temp,'gridex-replay-failure/reason.txt')),tail:()=>read(join(temp,'gridex-replay-failure/replay-tail.log'))}
}
const pullFailure='Retrying after 8s: ghcr.io/supabase/postgres:17.6.1.155\nfailed to pull docker image: Error response from daemon: Get "https://ghcr.io/v2/": net/http: TLS handshake timeout\nTry rerunning the command with --debug to troubleshoot the error.\n'
const portFailure='failed to start docker container "supabase_db_x": Error response from daemon: driver failed programming external connectivity: failed to bind host port 0.0.0.0:54322/tcp: address already in use\n\nTry configuring a different port in supabase/config.toml\n'
const unhealthy='supabase_db_x container logs:\nERROR:  relation "x" does not exist (SQLSTATE 42P01)\nsupabase_db_x container is not ready: unhealthy\n'
const sqlFailure='failed to pull docker image: earlier attempt\nApplying migration 20260101000000_x.sql...\nERROR: relation "x" does not exist (SQLSTATE 42P01)\nAt statement: 0\nselect 1\n'

it.each([['image_pull',pullFailure],['port_in_use',portFailure],['unhealthy',unhealthy]])('a start that fails with %s is retried twice at most, from a stopped stack',(cause,output)=>{
 const f=fixture(true),before=snapshot(f),start=startFailures(f,[output,output,output,output])
 const result=start.run();expect(result.status).toBe(1);expect(result.stdout).toBe('');expect(result.stderr).toBe(start.reason());expect(snapshot(f)).toEqual(before)
 expect(f.calls()).toEqual(['supabase:start','supabase:stop','supabase:start','supabase:stop','supabase:start','supabase:stop'])
 expect(start.reason()).toBe(`[GRIDEX-REPLAY-FAILURE] step=start exit_code=1 cause=${cause} attempts=3\n`)
 expect(start.summary()).toContain(start.reason().trim());expect(start.log()).toContain(output.split('\n')[0]);expect(start.tail()).toContain(output.split('\n')[0])
})
it('a retried start continues into the replay, and the first failing SQL is never run again',()=>{
 const f=fixture(true),before=snapshot(f),start=startFailures(f,[portFailure])
 const result=start.run();expect(result.status).toBe(86);expect(snapshot(f)).toEqual(before)
 expect(f.calls()).toEqual(['supabase:start','supabase:stop','supabase:start','psql','supabase:stop'])
 expect(start.reason()).toBe('[GRIDEX-REPLAY-FAILURE] step=start exit_code=86 cause=storage_owner_bootstrap attempts=2\n')
 expect(start.summary()).toContain('attempt 1 failed: cause=port_in_use; retried')
})
it('a failing migration in the replay is reported by name and never retried',()=>{
 const f=fixture(true),before=snapshot(f),start=startFailures(f,[])
 executable(join(f.bin,'psql'),"printf 'psql\\n' >> "+quote(f.trace)+"\nfor arg in \"$@\"; do if [[ \"$arg\" == */gridex-local-storage-owner-bootstrap.sql ]]; then exit 0; fi; done\nexit 3\n")
 const result=start.run();expect(result.status).toBe(3);expect(snapshot(f)).toEqual(before)
 expect(f.calls()).toEqual(['supabase:start','psql','psql','supabase:stop'])
 expect(start.reason()).toMatch(/^\[GRIDEX-REPLAY-FAILURE\] step=migrations exit_code=3 input=[0-9A-Za-z_.-]+\.sql\n$/)
})
it.each([['sql_failed',sqlFailure],['container_start','failed to start docker container "supabase_db_x": Error response from daemon: no space left on device\n'],['wrapper_refused','local_storage_wrapper_unqualified_clean_source\n'],['unknown',''],
 // En hämtning som lyckades på nytt försök får aldrig förklara ett senare fel.
 ['sql_failed',pullFailure+'Status: Downloaded newer image\npsql:/work/roles.sql:4: ERROR:  permission denied for schema auth\nLINE 1: grant usage\n        ^\nHINT:  Ask the owner\n'],
 ['unknown',pullFailure+'Status: Downloaded newer image\nfailed to create docker network: Error response from daemon: pool overlaps\nTry rerunning the command with --debug to troubleshoot the error.\n'],
 ['unknown',portFailure+'something new went wrong\n']])('a start that fails with %s is never retried',(cause,output)=>{
 const f=fixture(true),before=snapshot(f),start=startFailures(f,[output,output])
 expect(start.run().status).toBe(1);expect(snapshot(f)).toEqual(before);expect(f.calls()).toEqual(['supabase:start','supabase:stop'])
 expect(start.reason()).toBe(`[GRIDEX-REPLAY-FAILURE] step=start exit_code=1 cause=${cause} attempts=1\n`)
})
it('a stack that cannot be stopped is not started again',()=>{
 const f=fixture(true),start=startFailures(f,[pullFailure,pullFailure],1)
 expect(start.run().status).toBe(1);expect(f.calls()).toEqual(['supabase:start','supabase:stop','supabase:stop'])
 expect(start.log()).toContain('own stack could not be stopped, no retry')
})
it('the reason carries no output and the log tail carries no credential',()=>{
 const secret='sb_'+'secret_'+'SYNTHETICNOTREAL0001',word='SYNTHETIC-'+'NOT-A-PASSWORD'
 const f=fixture(true),start=startFailures(f,[`│ Secret Key │ ${secret} │\nservice_role_key: ${word}\npostgresql://postgres:${word}@127.0.0.1:54322/postgres\nAuthorization: Bearer ${word}\nboom\n`])
 expect(start.run().status).toBe(1);expect(start.log()).toContain(secret)
 for(const text of [start.reason(),start.summary(),start.tail()]){expect(text).not.toContain(secret);expect(text).not.toContain(word)}
 expect(start.tail()).toContain('boom')
})
it('without working redaction only the reason leaves the private file',()=>{
 const f=fixture(true),start=startFailures(f,['boom\n']);writeFileSync(join(f.root,'scripts/gridex-redact-native-evidence.py'),'raise SystemExit(1)\n')
 expect(start.run().status).toBe(1);expect(start.reason()).toContain('cause=unknown');expect(start.tail()).toBe('')
})
it('an early provenance failure also leaves a reason and its log',()=>{
 const f=fixture(),before=snapshot(f),start=startFailures(f,[]);rmSync(join(f.root,'scripts/gridex-aud-003-schema-fingerprint.sql'))
 expect(start.run().status).toBe(1);expect(snapshot(f)).toEqual(before);expect(f.calls()).toEqual([])
 expect(start.reason()).toBe('[GRIDEX-REPLAY-FAILURE] step=preflight exit_code=1\n');expect(start.tail()).toContain('missing replay provenance input')
})

const localDatabase='postgresql://postgres@127.0.0.1/postgres'

it('external replay rejects a remote URL before any SQL or source mutation',()=>{
 const f=fixture(false,'postgresql://postgres@replay-target.invalid/postgres'),before=snapshot(f)
 const result=preservedFailure(f,before)
 expect(result.stderr).toContain('external_replay_local_database_required')
 expect(f.calls()).toEqual([])
})

it('external replay rejects a nonempty catalogue before bootstrap',()=>{
 const f=fixture(false,localDatabase),before=snapshot(f)
 executable(join(f.bin,'psql'),"printf 'catalogue\n' >> "+quote(f.trace)+"\nprintf 'occupied\n'\n")
 const result=preservedFailure(f,before)
 expect(result.stderr).toContain('external_replay_application_catalogue_not_empty')
 expect(f.calls()).toEqual(['catalogue'])
})

it('external replay admits a local empty catalogue before its ordinary bootstrap',()=>{
 const f=fixture(true,localDatabase),before=snapshot(f)
 executable(join(f.bin,'psql'),
  'for arg in "$@"; do\n'+
  ' if [[ "$arg" == -c ]]; then printf "catalogue\\n" >> '+quote(f.trace)+'; printf "empty\\n"; exit 0; fi\n'+
  ' if [[ "$arg" == */gridex-supabase-compatible-bootstrap.sql ]]; then printf "bootstrap\\n" >> '+quote(f.trace)+'; exit 86; fi\n'+
  'done\nexit 87\n')
 const result=preservedFailure(f,before)
 expect(result.status).toBe(86)
 expect(f.calls()).toEqual(['catalogue','bootstrap'])
})
