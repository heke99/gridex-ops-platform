'use strict'
// Strict local check for the new module. The boundaries below are types only.
// Runtime checks in probe.cjs use the implementation from the pinned app.
const ts = require('/tmp/gridex-maintenance870/node_modules/typescript')
const fs = require('node:fs')
const cp = require('node:child_process')
const app = f=>cp.execFileSync('/usr/bin/git',['-C','../claim888','show','75b659c47d3d8d66a7e65bc20f0a041cb54a0c98:lib/'+f+'.ts'],{encoding:'utf8'})
const documents = app('customer-contracts/documents')
const src=fs.readFileSync('lib/customer-contracts/confirmationArchive.ts','utf8')
const boundary=`
declare function inspectPdfStructure(bytes: Uint8Array): {ok:true}|{ok:false;reason:string}
declare function instantMicros(value:string): bigint|null
declare function readConfirmationPoaPdf(scope:{companyId:string;customerId:string;powerOfAttorneyId:string},path:string,hash:string):Promise<Buffer>
declare function poaMailEvidenceIssues(poa:Record<string,unknown>):Array<{code:string;message:string}>
interface Lookup { eq(k:string,v:string):Lookup; maybeSingle():Promise<{error:unknown;data:unknown}> }
declare function tenantSelect(companyId:string,table:string):Lookup
declare function confirmationFilename(contractNumber:string):string
declare const CUSTOMER_CONTRACT_DOCUMENT_BUCKET:'customer-contract-documents'
${documents.slice(documents.indexOf('export type CustomerContractDocumentRow'),documents.indexOf('export function signedContractPath'))}
declare function downloadAndVerifyCustomerContractDocument(document:CustomerContractDocumentRow):Promise<Buffer>
declare function signedContractPath(input:{companyId:string;customerContractId:string;documentSha256:string}):string
`
const cfg = {target:ts.ScriptTarget.ES2022,strict:true,skipLibCheck:true,noEmit:true,types:['node'],typeRoots:['/tmp/gridex-maintenance870/node_modules/@types'],module:ts.ModuleKind.Node16,moduleResolution:ts.ModuleResolutionKind.Node16}
const file=process.cwd()+'/virtual.ts',host = ts.createCompilerHost(cfg),read=host.readFile.bind(host)
host.readFile=name=>name===file?boundary+src.replace(/^import (?!.*node:).*$/mg,''):read(name)
const p=ts.createProgram([file],cfg,host)
const diags=ts.getPreEmitDiagnostics(p)
if(diags.length)throw Error(ts.formatDiagnostics(diags,host))
console.log('PASS strict TypeScript for archive inspection against local interface subset')
