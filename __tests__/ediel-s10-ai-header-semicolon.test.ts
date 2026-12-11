// ediel-defect: E-AI-HUVUD-SEMIKOLON
import {describe,expect,it} from 'vitest'
import {AI_LIST_FORMAT_VERSION,parseAiBiTechnicalFile} from '@/lib/ediel/aiListFormat'

const header=['AI','54321','Nät','12345','Leverantör','202612010830','','20261101','20261201',AI_LIST_FORMAT_VERSION]
const detail=['001','735999999999999999','9','','','','','Gatan 1','12345','Orten','11111','M1','','','','','','197001011234','Namn','','',''].join(';')

describe('AI-listans huvudpost med avslutande semikolon (AB-H10, REV4-P-12)',()=>{
 it('huvud utan utfyllnad tas emot',()=>{
  expect(parseAiBiTechnicalFile(`${header.join(';')}\n${detail}\n`,'AI').rows).toHaveLength(1)
 })
 for(const pad of [1,12])it(`huvud med ${pad} avslutande semikolon tas emot`,()=>{
  const parsed=parseAiBiTechnicalFile(`${header.join(';')}${';'.repeat(pad)}\n${detail}\n`,'AI')
  expect(parsed.header).toMatchObject({listType:'AI',networkEdielId:'54321',version:AI_LIST_FORMAT_VERSION})
 })
 it('utfyllnad med innehåll eller längre än detaljraden avvisas',()=>{
  expect(()=>parseAiBiTechnicalFile(`${header.join(';')};X\n${detail}\n`,'AI')).toThrow('ai_list_header_invalid')
  expect(()=>parseAiBiTechnicalFile(`${header.join(';')}${';'.repeat(13)}\n${detail}\n`,'AI')).toThrow('ai_list_header_invalid')
 })
})
