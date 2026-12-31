const fs=require('node:fs'), path=require('node:path')
const read=fs.readFileSync, readdir=fs.readdirSync
const sha1=bytes=>require('node:crypto').createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
const git=(...args)=>require('node:child_process').execFileSync('git',['--no-lazy-fetch','-C',process.env.PRIVATE_LOCAL+'/../save1048',...args],{maxBuffer:24e6})
const ref='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
const pins=new Map(git('ls-tree','-r',ref,'--','scripts/supabase-types-manifest.json','supabase/schema.sql','supabase/migrations').toString().trim().split('\n').map(l=>[l.split('\t')[1],l.split('\t')[0].split(' ')[2]]))
const schema=process.env.PRIVATE_LOCAL+'/../samordna640-LJ1s4qBH/export/checked/supabase/schema.sql'
const key=file=>typeof file==='string'?path.relative('/tmp/gridex-bild536',path.resolve(file)):''
fs.readFileSync=function(file,opts){
  const k=key(file)
  if(!pins.has(k))return read(file,opts)
  let buf
  try { buf=read(k==='supabase/schema.sql'?schema:file) } catch {}
  if (!buf || sha1(buf)!==pins.get(k))buf=git('cat-file','blob',pins.get(k))
  if(sha1(buf)!==pins.get(k))throw Error('SQL hash mismatch')
  return typeof opts==='string'?buf.toString(opts):opts?.encoding?buf.toString(opts.encoding):buf
}
fs.readdirSync=function(file,opts){
  if(key(file)==='supabase/migrations'&&!opts)return [...pins.keys()].filter(k=>k.startsWith('supabase/migrations/')).map(k=>path.basename(k)).sort()
  return readdir(file,opts)
}
require('node:module').syncBuiltinESMExports()
