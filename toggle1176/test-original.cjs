'use strict'
const fs=require('node:fs')
const frozen=fs.readFileSync('../summary1164/export.cjs','utf8')
if(require('node:crypto').createHash('sha256').update(frozen).digest('hex')!=='d5178bc8fa6f3e69c4a461934b0dce67a0710a9efbbc0736bbd25c480138888c')throw Error('wrong loader')
const loader=frozen.split('\n').slice(0,79).join('\n')
if(!loader.endsWith('}'))throw Error('invalid loader')
new Function('require','proposed',loader+'\n'+fs.readFileSync('steps.cjs','utf8'))(require,process.argv[2]==='proposed').catch(err=>{console.error(err);process.exitCode=1})
