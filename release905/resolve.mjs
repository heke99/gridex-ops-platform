import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {stripTypeScriptTypes} from 'node:module'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const {calls,dynamic,expected,fixtures}=JSON.parse(readFileSync(0,'utf8'))
const {applyForwardMigration,isCaptured}=await import(pathToFileURL(resolve('__tests__/helpers/forwardMigration.ts')))
const directory='supabase/migrations/'
const digest=s=>createHash('sha256').update(s).digest('hex')
const files=readdirSync(directory)
assert.deepEqual(files.sort(),Object.keys(expected).sort())
for (const path of fixtures) stripTypeScriptTypes(readFileSync(path,'utf8'),{mode:'transform'})
for (const [pattern,name] of Object.entries(dynamic)) {
  assert.deepEqual(files.filter(item=>new RegExp(pattern).test(item)),[name])
}
for(const {path,kind,name,hash} of calls) {
  const full=name.endsWith('.sql')?name:name+'.sql'
  const sql=readFileSync(directory+full,'utf8')
  assert.equal(digest(sql),hash,path)
  if(kind!=='dynamic')assert.ok(readFileSync(path,'utf8').includes(name),path)
  assert.equal(isCaptured(full),false,full)
  if(kind==='prefix'){
    const parts=sql.split('-- Keep automation preferences')
    assert.equal(parts.length,2)
    assert.ok(parts[0].includes('create function gridex_first_z03.current_owner_v1'))
    assert.ok(parts[0].includes('first_z03_close_assignment'))
  }
  if(kind==='forward'){
    const seen=[]
    await applyForwardMigration({exec:async body=>{seen.push(digest(body))}},name)
    assert.deepEqual(seen,[hash],path)
  }
}
console.log('Real forwardMigration.ts with recorded exec only. Every intended SQL hash matched. No DB.')
