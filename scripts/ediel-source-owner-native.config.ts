import {execFileSync} from 'node:child_process'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {resolve,sep} from 'node:path'
import {defineConfig} from 'vitest/config'

// A separate, mandatory native suite. It cannot fall back to unit placeholders
// or a hosted project. The CLI status file stays in RUNNER_TEMP, never artifacts.
const statusPath = process.env.GRIDEX_NATIVE_STATUS
if (!statusPath) throw new Error('owned_native_status_required')
const status = JSON.parse(readFileSync(statusPath,'utf8')) as Record<string,string>
if (status.API_URL !== 'http://127.0.0.1:54321' || !status.SERVICE_ROLE_KEY || !status.ANON_KEY) {
  throw new Error('owned_local_supabase_required')
}
process.env.NEXT_PUBLIC_SUPABASE_URL = status.API_URL
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = status.ANON_KEY
process.env.SUPABASE_SERVICE_ROLE_KEY = status.SERVICE_ROLE_KEY
// Immutable pre-AV05 producer. Same lib, docs and packages as the 100-case
// historical run 50040610886. Only test originals and synthetic acceptance
// use this source. Receipt parsing and all later effects use today's checkout.
const revision = '91471dc7f615675a3e89399c29db5e2f5bb86830'
const root = resolve(__dirname,'..')
const git = (...args:string[]) => execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()

const hJobs=['z03h-z04h-supplier-native','z05-supplier-native','z08lk-native','clean-migration-replay']
// Native proofs distributes this suite dynamically. Only the exact loopback
// shard invocation may load the pinned source through the fixture helper.
const nativeShard = process.env.GITHUB_JOB==='shard' &&
  process.env.GITHUB_REPOSITORY==='heke99/gridex-ops-platform' &&
  /^[1-8]$/.test(process.env.SHARD??'') &&
  process.argv.includes('scripts/native-proofs.config.ts') &&
  process.argv.includes('--shard='+process.env.SHARD+'/8')
if (nativeShard) hJobs.push('shard')
// Temporary four-way measurement. Only the local, pinned historical helper is allowed.
const measureFour = process.env.GITHUB_ACTIONS==='true' &&
  process.env.GITHUB_JOB==='measure-four' &&
  process.env.GITHUB_REPOSITORY==='heke99/gridex-ops-platform' &&
  process.env.GITHUB_EVENT_NAME==='push' &&
  process.env.GITHUB_REF==='refs/heads/codex/vaga-20270109' &&
  process.env.GITHUB_WORKFLOW_REF==='heke99/gridex-ops-platform/.github/workflows/ci-four-measure.yml@refs/heads/codex/vaga-20270109' &&
  /^[1-4]$/.test(process.env.PART??'') &&
  process.argv.includes('scripts/ediel-source-owner-native.config.ts') &&
  process.argv.includes('--reporter=./scripts/ci-four-ids.mjs')
if (measureFour) hJobs.push('measure-four')
function loadHistoricalH() {
  if(process.env.GITHUB_ACTIONS==='true' && !hJobs.includes(process.env.GITHUB_JOB??'')) {
    throw Error('historical_h_job_not_authorized')
  }
  try {
    git('cat-file','-e',revision+'^{commit}')
  } catch {
    // Only the dedicated shallow CI checkout may retrieve the pinned source.
    if (process.env.GITHUB_ACTIONS!=='true' || process.env.GITHUB_REPOSITORY!=='heke99/gridex-ops-platform' ||
        !hJobs.includes(process.env.GITHUB_JOB??'')) throw Error('historical_h_source_unavailable')
    git('fetch','--no-tags','--no-write-fetch-head','--depth=1','origin',revision)
  }
  if (git('rev-parse',revision+'^{tree}')!=='6810352d6f7c27247bbc07ccde9276657c5d303b') throw Error('historical_h_source_mismatch')
  // generatedFs reads from cwd, and both module graphs use the locked install.
  git('diff','--exit-code','--quiet',revision,'--','package.json','package-lock.json','lib/ediel/rules/generated')
  const prior = mkdtempSync(resolve(root,'.historical-h-'))
  process.once('exit',()=>rmSync(prior,{recursive:true,force:true}))
  git('archive','--format=tar','--output='+resolve(prior,'source.tar'),revision,'lib','docs/ediel','types')
  execFileSync('tar',['-xf','source.tar'],{cwd:prior})
  console.info('Historical H fixture source',revision,'synthetic test transport only')
  return prior
}
let archive:string|undefined

// Retain the standard alias for unrelated suites. Only an explicit historical
// import in an H suite may materialize the pinned test source.
const hSuite=process.env.GITHUB_ACTIONS==='true'
  ? hJobs.includes(process.env.GITHUB_JOB??'')
  : process.argv.some(arg=>/ediel-(at-z03h-z04h-supplier|z05-supplier|z08lk|source-owner)-native\.config/.test(arg))
const historical=defineConfig({
  resolve:{alias:[
    {find:/^server-only$/,replacement:resolve(root,'node_modules/next/dist/compiled/server-only/empty.js')},
  ]},
  plugins:[{
    name:'ediel-h-versioned-test-imports',
    enforce:'pre',
    async resolveId(source,importer,options) {
      const historical=source.startsWith('@historical-h/')
      if(!historical && !source.startsWith('@/')) return null
      if(historical && (nativeShard || measureFour) && importer!==resolve(root,'scripts/helpers/nationalRescissionNative.ts')) {
        throw Error('historical_h_unexpected_importer')
      }
      if(historical) archive??=loadHistoricalH()
      const base=archive && (historical || importer?.startsWith(archive+sep)) ? archive : root
      const id=resolve(base,source.slice(historical ? '@historical-h/'.length : 2))
      if(!id.startsWith(base+sep)) throw Error('historical_h_invalid_import')
      const found=await this.resolve(id,importer,{...options,skipSelf:true})
      if(!found || !found.id.startsWith(base+sep)) throw Error('historical_h_unresolved_import:'+source)
      return found
    },
  }],
})
export default defineConfig({
  ...(hSuite ? historical : {
    resolve:{alias:[{find:'@',replacement:resolve(__dirname,'..')},{find:/^server-only$/,replacement:resolve(__dirname,'../node_modules/next/dist/compiled/server-only/empty.js')}]},
  }),
  test:{environment:'node',include:[
    'scripts/staff-case-write-native.test.ts',
    'scripts/staff-case-create-native.test.ts',
    'scripts/staff-customer-write-native.test.ts',
    'scripts/staff-identity-provider-native.test.ts',
    'scripts/staff-user-concurrency-native.test.ts',
    'scripts/staff-user-client-concurrency-native.test.ts',
    'scripts/ediel-source-owner-native.test.ts',
    'scripts/ediel-canonical-signature-billing-projection-native.test.ts',
    'scripts/ediel-online-poa-capture-native.test.ts',
    'scripts/ediel-test-original-outcome-native.test.ts',
    'scripts/ediel-closure-wire-native.test.ts',
    'scripts/ediel-utilts-consumption-native.test.ts',
    'scripts/ediel-correction-context-native.test.ts',
    'scripts/ediel-correction-process-native.test.ts',
    'scripts/ediel-document-reference-native.test.ts',
    'scripts/ediel-document-reference-dispatch-native.test.ts',
    'scripts/ediel-z04-ack-native.test.ts',
    'scripts/ediel-utilts-err-gateway-native.test.ts',
    'scripts/ediel-utilts-s02-required-native.test.ts',
    'scripts/ediel-outbound-ack-replay-native.test.ts',
    'scripts/ediel-prodat-mixed-native.test.ts',
    'scripts/ediel-transport-data-query-plan-native.test.ts',
    'scripts/ediel-requested-change-native.test.ts',
    'scripts/ediel-registry-import-native.test.ts',
    'scripts/ediel-artifact-retention-native.test.ts',
    'scripts/ediel-customer-retention-native.test.ts',
    'scripts/ediel-transport-exception-native.test.ts',
    'scripts/ediel-service-evidence-native.test.ts',
    'scripts/ediel-sc-003-005-service-native.test.ts',
    'scripts/ediel-at-z15c-z18v-esco-native.test.ts',
    'scripts/ediel-at-z14n-esco-native.test.ts',
    'scripts/ediel-esco-10-11-projection-native.test.ts',
    'scripts/ediel-sc-010-beneficiary-export-native.test.ts',
    'scripts/ediel-sc-071-projection-revocation-native.test.ts',
    'scripts/ediel-sc014-technical-intake-native.test.ts',
    'scripts/ediel-dsn-source-native.test.ts',
    'scripts/ediel-tr-05-recovery-native.test.ts',
    'scripts/ediel-tr-10-reconciliation-native.test.ts',
    'scripts/ediel-ack-first-reception-native.test.ts',
    'scripts/ediel-regulated-supply-ground-native.test.ts',
    'scripts/ediel-blob-retention-native.test.ts',
    'scripts/ediel-confirmed-customer-bilateral-native.test.ts',
    'scripts/ediel-prodat-ack-raw-scope-native.test.ts',
    'scripts/ediel-bilateral-prodat-profile-native.test.ts',
    'scripts/ediel-ai-purpose-source-native.test.ts',
    'scripts/ediel-customer-record-retention-native.test.ts',
    'scripts/ediel-ai-network-original-native.test.ts',
    'scripts/ediel-network-registry-source-native.test.ts',
    'scripts/ediel-fresh-business-incident-native.test.ts',
    'scripts/ediel-bilateral-prodat-h-original-native.test.ts',
    'scripts/ediel-process-journal-retention-native.test.ts',
    'scripts/ediel-registry-route-certificate-native.test.ts',
    'scripts/ediel-finance-copy-retention-native.test.ts',
    'scripts/ediel-z06f-reading-followup-native.test.ts',
    'scripts/ediel-decision-original-retention-native.test.ts',
    'scripts/ediel-inbound-reception-actual-columns-native.test.ts',
    'scripts/ediel-retention-grant-native-clock-native.test.ts',
    'scripts/ediel-prodat-object-batch-current-source-native.test.ts',
    'scripts/ediel-original-source-intake-native.test.ts',
    'scripts/ediel-db02-profile-periods-native.test.ts',
  ],setupFiles:['scripts/helpers/ediel-native-permission-catalog.setup.ts'],testTimeout:120000,hookTimeout:120000,fileParallelism:false},
})
