'use strict'
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync('../session1098/test.cjs','utf8').split('async function scenario(')[0].replace("?'selection.ts':","?'../session1098/selection.ts':")
vm.compileFunction(harness+fs.readFileSync('probe.cjs','utf8'),['require'],{filename:'choice1136-local'})(require)
