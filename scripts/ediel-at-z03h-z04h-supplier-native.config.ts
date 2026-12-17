import {execFileSync} from 'node:child_process'
import {mkdtempSync, rmSync} from 'node:fs'
import {resolve, sep} from 'node:path'
import {defineConfig} from 'vitest/config'
import ownerConfig from './ediel-source-owner-native.config'

// Immutable pre-AV05 producer. Same lib, docs and packages as the 100-case
// historical run 50040610886. Only test originals and synthetic acceptance
// use this source. Receipt parsing and all later effects use today's checkout.
const revision = '91471dc7f615675a3e89399c29db5e2f5bb86830'
const root = resolve(__dirname,'..')
const git = (...args:string[]) => execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
try {
  git('cat-file','-e',revision+'^{commit}')
} catch {
  // Only the dedicated shallow CI checkout may retrieve the pinned source.
  if (process.env.GITHUB_ACTIONS!=='true' || process.env.GITHUB_REPOSITORY!=='heke99/gridex-ops-platform' ||
      process.env.GITHUB_JOB!=='z03h-z04h-supplier-native') throw Error('historical_h_source_unavailable')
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

export default defineConfig({...ownerConfig,
  resolve:{alias:[
    {find:'@historical-h',replacement:prior},
    {find:/^server-only$/,replacement:resolve(root,'node_modules/next/dist/compiled/server-only/empty.js')},
  ]},
  plugins:[{
    name:'ediel-h-versioned-test-imports',
    enforce:'pre',
    async resolveId(source,importer,options) {
      if(!source.startsWith('@/')) return null
      const base=importer?.startsWith(prior+sep) ? prior : root
      const id=resolve(base,source.slice(2))
      if(!id.startsWith(base+sep)) throw Error('historical_h_invalid_import')
      const found=await this.resolve(id,importer,{...options,skipSelf:true})
      if(!found || !found.id.startsWith(base+sep)) throw Error('historical_h_unresolved_import:'+source)
      return found
    },
  }],
  test:{...ownerConfig.test,include:['scripts/ediel-at-z03h-z04h-supplier-native.test.ts']},
})
