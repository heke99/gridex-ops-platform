import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {resolve,sep} from 'node:path'
import {defineConfig} from 'vitest/config'

import base from './ediel-source-owner-native.config'

// Reuse the unchanged suite, setup, time limits and local-only database checks.
// Restrict the historical importer to this one measurement workflow.
// Immutable pre-AV05 producer. Same lib, docs and packages as the 100-case
// historical run 50040610886. Only test originals and synthetic acceptance
// use this source. Receipt parsing and all later effects use today's checkout.
const revision = '91471dc7f615675a3e89399c29db5e2f5bb86830'
const root = resolve(__dirname,'..')
const git = (...args:string[]) => execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()

const measureFour = process.env.GITHUB_ACTIONS==='true' &&
  process.env.GITHUB_JOB==='measure-four' &&
  process.env.GITHUB_REPOSITORY==='heke99/gridex-ops-platform' &&
  process.env.GITHUB_EVENT_NAME==='push' &&
  process.env.GITHUB_REF==='refs/heads/codex/vaga-20270109' &&
  process.env.GITHUB_WORKFLOW_REF==='heke99/gridex-ops-platform/.github/workflows/ci-four-measure.yml@refs/heads/codex/vaga-20270109' &&
  /^[1-4]$/.test(process.env.PART??'') &&
  process.argv.includes('scripts/ci-four.config.ts') &&
  process.argv.includes('--reporter=./scripts/ci-four-ids.mjs')
if (!measureFour) throw Error('measurement_job_not_authorized')
function loadHistoricalH() {
  try {
    git('cat-file','-e',revision+'^{commit}')
  } catch {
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

export default defineConfig({
  ...base,
  resolve:{alias:[
    {find:/^server-only$/,replacement:resolve(root,'node_modules/next/dist/compiled/server-only/empty.js')},
  ]},
  plugins:[{
    name:'ediel-h-versioned-test-imports',
    enforce:'pre',
    async resolveId(source,importer,options) {
      const historical=source.startsWith('@historical-h/')
      if(!historical && !source.startsWith('@/')) return null
      if(historical && importer!==resolve(root,'scripts/helpers/nationalRescissionNative.ts')) {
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
