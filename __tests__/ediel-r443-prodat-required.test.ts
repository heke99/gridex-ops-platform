import { mottagningskrav } from '@/lib/ediel/prodat/mottagning/registerregler'
import { validateProdatEndUserPolicy } from '@/lib/ediel/rulebook/prodatEndUserPolicy'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateCanonicalPolicyFields } from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { expect, it } from 'vitest'
import { canonicalProdat26AFieldRules } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { fieldRulePresent, validateFieldMatrixPayload } from '@/lib/ediel/rulebook/fieldMatrix'
import { head } from './fixtures/prodat-identity'
import { characteristic, input, line, qty, raw, type Parts } from './fixtures/prodat-register'

// R cells extracted independently from R44.3 bas/falt.jsonl
// SHA256 46c344d388efb11cda00041f4700fdb9270c7edd53cb641c63ed9bba117874a7
const profiles = [
  ['P26', 'Z01L', 'DDQ', 'Ut', '311 312 202 203 205 206 207 208 314 209 210 223 260 261 226 UD 227 228 231 232 316'],
  ['P26', 'Z01LK', 'DDQ', 'Ut', '311 312 202 203 205 206 207 208 314 209 210 223 260 261 226 UD 227 228 231 232 316'],
  [
    'P26',
    'Z02L',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 217 223 260 226 UD 227 228 231 232 316 IT 233 234',
  ],
  [
    'P26',
    'Z02LK',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 217 223 260 226 UD 227 228 231 232 316 IT 233 234',
  ],
  [
    'P26',
    'Z03L',
    'DDQ',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 209 210 217 223 260 261 226 UD 227 228 231 232 316 262',
  ],
  [
    'P26',
    'Z03LK',
    'DDQ',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 209 210 217 223 260 261 226 UD 227 228 231 232 316 262',
  ],
  [
    'P26',
    'Z03C',
    'DDQ',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 209 210 217 223 260 261 226 UD 227 228 231 232 316 262',
  ],
  [
    'P26',
    'Z04L',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 210 508 213 217 306 222 223 254 242 224 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P26',
    'Z04LK',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 210 508 213 217 306 222 223 254 242 224 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P26',
    'Z04C',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 210 508 213 217 306 222 223 254 242 224 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P26',
    'Z04A',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 210 508 213 217 306 222 223 254 242 224 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P26',
    'Z04D',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 210 508 213 217 306 222 223 254 242 224 260 319 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P26',
    'Z05L',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 211 223 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P26',
    'Z05LK',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 211 223 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P26',
    'Z05C',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 211 223 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P26',
    'Z06E',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 216 222 223 260 226 UD 227 228 316 IT 233 234 262',
  ],
  [
    'P26',
    'Z06F',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 216 508 217 306 222 223 254 242 260 226 IT 233 234 262',
  ],
  [
    'P26',
    'Z06G',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 216 306 222 223 254 242 260 226 IT 233 234 262',
  ],
  [
    'P26',
    'Z08H',
    'DDQ',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 209 211 223 260 226 UD 227 228 231 232 316 262',
  ],
  [
    'P26',
    'Z08LK',
    'DDQ',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 209 211 223 260 226 UD 227 228 231 232 316 262',
  ],
  ['P26', 'Z09B', 'DDQ', 'Ut', '311 312 202 203 313 205 206 207 208 314 209 216 223 260 226 262'],
  ['P26', 'Z09D', 'DDQ', 'Ut', '311 312 202 203 313 205 206 207 208 314 209 223 260 226 262'],
  ['P26', 'Z09E', 'DDQ', 'Ut', '311 312 202 203 313 205 206 207 208 314 209 216 223 260 226 UD 227 228 316 262'],
  ['P26', 'Z09F', 'DDQ', 'Ut', '311 312 202 203 313 205 206 207 208 314 209 216 217 223 260 226 262'],
  ['P26', 'Z09G', 'DDQ', 'Ut', '311 312 202 203 313 205 206 207 208 314 209 216 217 223 260 226 262'],
  ['P26', 'Z10M', 'DDQ', 'In', '311 312 202 203 313 205 206 207 208 314 209 216 508 217 222 223 224 225 260 226 262'],
  [
    'P26',
    'Z13V',
    'DGI',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 302 217 222 223 506 513 261 226 UD 227 228 316',
  ],
  [
    'P26',
    'Z13VH',
    'DGI',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 302 321 217 222 223 506 513 261 226 UD 227 228 316',
  ],
  [
    'P26',
    'Z14V',
    'DGI',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 302 508 326 217 222 223 506 513 322 260 226 325 UD 227 228 316 IT 233 234',
  ],
  [
    'P26',
    'Z14VH',
    'DGI',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 302 508 326 217 222 223 506 513 322 260 226 325 UD 227 228 316 IT 233 234',
  ],
  ['P26', 'Z14N', 'DGI', 'In', '311 312 202 203 313 205 206 207 208 314 223 322 226'],
  [
    'P26',
    'Z15V',
    'DGI',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 327 223 322 324 260 226 325 UD 227 228 316',
  ],
  [
    'P26',
    'Z15VH',
    'DGI',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 327 223 322 324 260 226 325 UD 227 228 316',
  ],
  [
    'P26',
    'Z15C',
    'DGI',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 327 223 322 324 260 226 325 UD 227 228 316',
  ],
  ['P26', 'Z18V', 'DGI', 'Ut', '311 312 202 203 313 205 206 207 208 314 209 327 223 324 260 226 325 UD 227 228 316'],
  [
    'P26',
    'Z03-Z25',
    'DDQ',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 209 210 217 223 260 261 226 UD 227 228 231 232 316 262',
  ],
  [
    'P26',
    'Z04-Z25',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 210 508 213 217 306 222 223 254 242 224 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P26',
    'Z05-Z25',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 211 223 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  ['P27', 'Z01L', 'DDQ', 'Ut', '311 312 202 203 205 206 207 208 314 209 210 223 260 261 226 UD 227 228 231 232 316'],
  ['P27', 'Z01LK', 'DDQ', 'Ut', '311 312 202 203 205 206 207 208 314 209 210 223 260 261 226 UD 227 228 231 232 316'],
  [
    'P27',
    'Z02L',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 217 223 260 226 UD 227 228 231 232 316 IT 233 234',
  ],
  [
    'P27',
    'Z02LK',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 217 223 260 226 UD 227 228 231 232 316 IT 233 234',
  ],
  [
    'P27',
    'Z03L',
    'DDQ',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 209 210 217 223 260 261 226 UD 227 228 231 232 316 262',
  ],
  [
    'P27',
    'Z03LK',
    'DDQ',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 209 210 217 223 260 261 226 UD 227 228 231 232 316 262',
  ],
  [
    'P27',
    'Z03C',
    'DDQ',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 209 210 217 223 260 261 226 UD 227 228 231 232 316 262',
  ],
  [
    'P27',
    'Z04L',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 210 508 213 217 306 222 223 254 242 224 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P27',
    'Z04LK',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 210 508 213 217 306 222 223 254 242 224 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P27',
    'Z04C',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 210 508 213 217 306 222 223 254 242 224 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P27',
    'Z04A',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 210 508 213 217 306 222 223 254 242 224 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P27',
    'Z04D',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 210 508 213 217 306 222 223 254 242 224 260 319 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P27',
    'Z05L',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 211 223 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P27',
    'Z05LK',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 211 223 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P27',
    'Z05C',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 211 223 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P27',
    'Z06E',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 216 222 223 260 226 UD 227 228 316 IT 233 234 262',
  ],
  [
    'P27',
    'Z06F',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 216 508 217 306 222 223 254 242 260 226 IT 233 234 262',
  ],
  [
    'P27',
    'Z06G',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 216 306 222 223 254 242 260 226 IT 233 234 262',
  ],
  [
    'P27',
    'Z08H',
    'DDQ',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 209 211 223 260 226 UD 227 228 231 232 316 262',
  ],
  [
    'P27',
    'Z08LK',
    'DDQ',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 209 211 223 260 226 UD 227 228 231 232 316 262',
  ],
  ['P27', 'Z09B', 'DDQ', 'Ut', '311 312 202 203 313 205 206 207 208 314 209 216 223 260 226 262'],
  ['P27', 'Z09D', 'DDQ', 'Ut', '311 312 202 203 313 205 206 207 208 314 209 223 260 226 262'],
  ['P27', 'Z09E', 'DDQ', 'Ut', '311 312 202 203 313 205 206 207 208 314 209 216 223 260 226 UD 227 228 316 262'],
  ['P27', 'Z09F', 'DDQ', 'Ut', '311 312 202 203 313 205 206 207 208 314 209 216 217 223 260 226 262'],
  ['P27', 'Z09G', 'DDQ', 'Ut', '311 312 202 203 313 205 206 207 208 314 209 216 217 223 260 226 262'],
  ['P27', 'Z10M', 'DDQ', 'In', '311 312 202 203 313 205 206 207 208 314 209 216 508 217 222 223 224 225 260 226 262'],
  [
    'P27',
    'Z13V',
    'DGI',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 302 217 222 223 506 513 261 226 UD 227 228 316',
  ],
  [
    'P27',
    'Z13VH',
    'DGI',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 302 321 217 222 223 506 513 261 226 UD 227 228 316',
  ],
  [
    'P27',
    'Z14V',
    'DGI',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 302 508 326 217 222 223 506 513 322 260 226 325 UD 227 228 316 IT 233 234',
  ],
  [
    'P27',
    'Z14VH',
    'DGI',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 302 508 326 217 222 223 506 513 322 260 226 325 UD 227 228 316 IT 233 234',
  ],
  ['P27', 'Z14N', 'DGI', 'In', '311 312 202 203 313 205 206 207 208 314 223 322 226'],
  [
    'P27',
    'Z15V',
    'DGI',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 327 223 322 324 260 226 325 UD 227 228 316',
  ],
  [
    'P27',
    'Z15VH',
    'DGI',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 327 223 322 324 260 226 325 UD 227 228 316',
  ],
  [
    'P27',
    'Z15C',
    'DGI',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 327 223 322 324 260 226 325 UD 227 228 316',
  ],
  ['P27', 'Z18V', 'DGI', 'Ut', '311 312 202 203 313 205 206 207 208 314 209 327 223 324 260 226 325 UD 227 228 316'],
  [
    'P27',
    'Z03-Z25',
    'DDQ',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 209 210 217 223 260 261 226 UD 227 228 231 232 316 262',
  ],
  [
    'P27',
    'Z04-Z25',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 210 508 213 217 306 222 223 254 242 224 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P27',
    'Z05-Z25',
    'DDQ',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 211 223 260 226 UD 227 228 231 232 316 IT 233 234 262',
  ],
  [
    'P27',
    'Z13S',
    'DGI',
    'Ut',
    '311 312 202 203 313 205 206 207 208 314 302 217 222 223 506 513 261 226 UD 227 228 316',
  ],
  [
    'P27',
    'Z14S',
    'DGI',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 302 508 326 217 222 223 506 513 322 260 226 325 UD 227 228 316 IT 233 234',
  ],
  [
    'P27',
    'Z15S',
    'DGI',
    'In',
    '311 312 202 203 313 205 206 207 208 314 209 327 223 322 324 260 226 325 UD 227 228 316',
  ],
  ['P27', 'Z18S', 'DGI', 'Ut', '311 312 202 203 313 205 206 207 208 314 209 327 223 324 260 226 325 UD 227 228 316'],
] as const
const reason: Record<string, string> = {
  L: 'Z22',
  LK: 'Z23',
  C: 'Z24',
  H: 'Z25',
  A: 'Z26',
  D: 'Z70',
  B: 'Z27',
  E: 'E34',
  F: 'E64',
  G: 'E32',
  M: 'E58',
  N: 'Z96',
  V: 'S17',
  VH: 'S18',
  S: 'S19',
}

const dates: Record<string, string> = {
  210: '92',
  211: '93',
  216: '157',
  302: '90',
  321: '91',
  326: '693',
  327: '164',
  508: '354',
}
const references: Record<string, string> = {
  224: 'MG',
  225: 'Z02',
  226: 'LI',
  260: 'Z05',
  261: 'ANJ',
  319: 'Z07',
  325: 'Z09',
}
const values: Record<string, [string, string, number?]> = {
  217: ['Z04', 'Z03'],
  222: ['Z12', 'D', 3],
  242: ['Z14', 'L639Q', 3],
  254: ['Z15', 'Z31'],
  306: ['Z07', 'Z12'],
  322: ['Z23', 'A74'],
  324: ['Z25', 'B79'],
  506: ['Z14', '8716867000030', 4],
  513: ['Z22', 'E19'],
}
const parties: Record<string, [string, number]> = {
  227: ['UD', 2],
  228: ['UD', 4],
  231: ['UD', 8],
  232: ['UD', 6],
  316: ['UD', 9],
  233: ['IT', 2],
  234: ['IT', 5],
  262: ['Z02', 2],
}
const groups: Record<string, string> = { UD: 'END_USER_GROUP', IT: 'INSTALLATION_GROUP' }

// Isolate the physical field. This is not a complete transaction or an ACK decision.
for (const [edition, variant, role, direction, fields] of profiles) {
  const code = variant.slice(0, 3)
  const newer = edition === 'P27'
  const rules = canonicalProdat26AFieldRules(code, {
    at: newer ? '2027-04-15' : '2026-09-17',
    variant: newer ? variant : undefined,
  })
  const application = '23-' + role + '-PRODAT'
  const tx = reason[variant.slice(3).replace('-Z25', 'H')]
  const cases = fields
    .split(' ')
    .map((field) => ({
      field,
      id: (newer ? 'FK-P27-PF-' : 'FK-PF-') + variant + '-' + (groups[field] ? 'NAD-' : '') + field,
    }))
  it.for(cases)('$id', ({ field }, { task }) => {
    const target = groups[field] ?? field
    const rule = rules.find((r) => r.fieldNumber === target)!
    expect(rule).toBeDefined()
    expect(tx).toBeTruthy()
    const check = (add: boolean) => {
      const parts: Parts[] = head()
      if (!add && (field === '207' || field === '208')) {
        const i = field === '207' ? 0 : 1
        parts[i] = parts[i].map((p, j) => (j === 2 ? ['', '160', 'SVK'] : p))
      }
      const seq = field === '314' && !add ? '' : '1'
      parts.push(
        fields.split(' ').includes('209') && (field !== '209' || add)
          ? line(seq, '735123456789012345', undefined, '9')
          : ['LIN', seq],
      )
      if (add && dates[field])
        parts.push(['DTM', field === '508' ? ['354', '15', '806'] : [dates[field], '202710010000', '203']])
      if (add && field === '213') parts.push(qty('100'))
      if (add || field !== '223') parts.push(...characteristic('Z13', tx))
      if (add && field === '217' && ['Z09F', 'Z14S'].includes(variant)) parts.push(...characteristic('Z04', 'Z04'))
      else if (add && field === '322' && variant === 'Z14N') parts.push(...characteristic('Z23', 'A76'))
      else if (add && values[field]) parts.push(...characteristic(...values[field]))
      if (add && references[field]) parts.push(['RFF', [references[field], 'REF']])
      if (add && groups[field]) parts.push(['NAD', field])
      if (parties[field]) {
        const [party, position] = parties[field]
        const row: (string | string[])[] = ['NAD', party]
        while (row.length < position) row.push('')
        if (add)
          row.push(
            position === 2
              ? party === 'UD'
                ? ['001', '', '89']
                : party === 'IT'
                  ? ['735123456789012345', '', '9']
                  : ['54321', '160', 'SVK']
              : position === 9
                ? 'SE'
                : position === 8
                  ? '11122'
                  : 'VALUE',
          )
        parts.push(row)
      }
      let payload = raw(parts, code).replace('23-DDQ-PRODAT', application)
      if (newer)
        payload = payload.replace('E2SE6A', 'E2SE7A').replace('260917:', '270415:').replace('20260917', '20270415')
      if (!add) {
        const omit: Record<string, [string, string]> = {
          311: [application, ''],
          312: [newer ? 'E2SE7A' : 'E2SE6A', ''],
          202: ['BGM+' + code + '+', 'BGM++'],
          203: ['+D+9+', '++9+'],
          313: ["+AB'", "+'"],
          205: ['137:' + (newer ? '20270415' : '20260917') + '1200:', '137::'],
          206: ['ZZZ:1:', 'ZZZ::'],
        }
        if (omit[field]) payload = payload.replace(...omit[field])
      }
      const parsed = tokenizeEdifact(payload)
      const wire = {
        ...input(payload, code),
        applicationReference:
          segmentComposite(
            parsed.segments.find((t) => t.tag === 'UNB'),
            7,
            parsed.una,
          )[0] || null,
        direction: direction === 'In' ? ('inbound' as const) : ('outbound' as const),
        mode: direction === 'In' ? ('parse' as const) : ('send' as const),
      }
      // The P26 function table includes cells promoted to mandatory only by subtype.
      // Preserve the actual policy at that level instead of overriding its requirement.
      if (rule.requirement === 'dependent' && variant === 'Z06E' && ['UD', '227', '228', '316'].includes(field)) {
        const findings = validateProdatEndUserPolicy(wire, [rule])
        return {
          present: fieldRulePresent(rule, wire),
          issues: findings
            .filter(
              (i) =>
                i.blocking &&
                i.fieldPath === rule.segmentPath &&
                (field !== 'UD' || i.code === 'PRODAT_DEPENDENT_END_USER_CARDINALITY_INVALID'),
            )
            .map((i) => i.code + '@' + i.fieldPath),
        }
      }
      if ((rule.requirement === 'dependent' || (field === '313' && !variant.endsWith('S'))) && direction === 'In') {
        const policy = resolveCanonicalEdielPolicy({
          family: 'PRODAT',
          messageCode: code,
          subtypeOrReasonCode: variant.slice(3).replace('-Z25', 'H'),
          direction: 'inbound',
          referenceDate: newer ? '2027-04-15' : '2026-09-17',
          mode: 'parse',
          applicationReference: application,
          bilateralCapabilityVerified: true,
        })
        const findings = validateCanonicalPolicyFields({
          policy,
          rawPayload: payload,
          rawSegments: wire.rawSegments,
          una: wire.una,
        })
        return {
          present: fieldRulePresent(rule, wire),
          issues: findings
            .filter(
              (i) =>
                i.blocking &&
                ((i.prodatDiagnostic?.kind === 'field' && i.prodatDiagnostic.fieldNumber === target) ||
                  i.fieldPath === rule.segmentPath),
            )
            .map((i) => i.code + '@' + i.fieldPath),
        }
      }
      const issues = validateFieldMatrixPayload(wire, [rule]).filter((i) => i.blocking)
      return { present: fieldRulePresent(rule, wire), issues: issues.map((i) => i.code + '@' + i.fieldPath) }
    }
    const yes = check(true),
      no = check(false)
    Object.assign(task.meta, { yes, no, usage: rule.requirement, edition, variant, role, direction, tx })
    expect(yes.present).toBe(true)
    expect(no.present).toBe(false)
    expect(yes.issues).toEqual([])
    if (field === '313' && direction === 'In' && tx === 'S19') {
      // The receiving register controls omission separately from the table.
      const receipt = mottagningskrav({ code, subtype: 'S', at: '2027-04-15T12:00:00+01:00' })
      expect(receipt.saknasUtanFel.has('313')).toBe(true)
      Object.assign(task.meta, { omissionAtReceipt: true, rules: receipt.regler })
    }
    // T18 permits an absent request at reception. S19 exercises the dated
    // field table alone and supplies no evidence of activation or reception.
    if (field === '313' && direction === 'In' && !variant.endsWith('S')) expect(no.issues).toEqual([])
    else {
      const expected = ['205', '206', '207', '208'].includes(field)
        ? 'FIELD_MATRIX_FIELD_FORMAT_INVALID'
        : rule.requirement === 'dependent' && field === '506'
          ? 'PRODAT_ENERGY_PRODUCT_REQUIRED'
          : rule.requirement === 'dependent' && variant === 'Z06E' && field === 'UD'
            ? 'PRODAT_DEPENDENT_END_USER_CARDINALITY_INVALID'
            : rule.requirement === 'dependent' && code === 'Z14' && groups[field]
              ? 'PRODAT_DEPENDENT_FIELD_MISSING'
              : 'FIELD_MATRIX_REQUIRED_FIELD_MISSING'
      expect(no.issues).toEqual([
        ...(field === '314' ? ['PRODAT_REGISTER_STRUCTURE_INVALID@LIN'] : []),
        expected + '@' + rule.segmentPath,
      ])
    }
  })
}
