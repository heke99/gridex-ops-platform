'use strict'
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
const {sender,guard,preview}=require('./integrate.cjs')
const file=(path,h)=>{const s=fs.readFileSync(path,'utf8');assert.equal(crypto.createHash('sha256').update(s).digest('hex'),h);return s}
const frozen=JSON.parse(file('../mail917/frozen.json','4e4fd4abf7355eef45a6f6d909d8af9f479dadcd144a5aef7a301cc6d6e41a4d'))
const parts=[
 ['lib/customer-contracts/onlineSigning.ts',frozen.online,sender],
 ['mail901/20270120679255_first_mail_gate.sql',file('../mail901/supabase/migrations/20270120679255_first_mail_gate.sql','c94102dbb9bedaa003393bbbbac22a09552b9bb14d4ccd9d29ee8a0df885e5b9'),guard],
 ['owner905/owner-mail-preview.sql',file('../owner905/owner-mail-preview.sql','fecee102e2314089b6283ea7cdc66a908c2eb544f60afd05b5a8e0e98d902039'),preview]]
for(const [path,prior,apply] of parts){
 const r=spawnSync('/usr/bin/python3',['-IB','-c',"import difflib,sys,json;name,b,a=json.load(sys.stdin);sys.stdout.writelines(difflib.unified_diff(b.splitlines(True),a.splitlines(True),'a/'+name,'b/'+name))"],{input:JSON.stringify([path,prior,apply(prior)]),encoding:'utf8'})
 assert.equal(r.status,0);process.stdout.write(r.stdout)
}
