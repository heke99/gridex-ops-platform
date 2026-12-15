import type { Faltkrav } from './faltkrav'

// R44.3 bas/falt, P27 r1. Only presence within an applicable parent.
// A handwritten code/content rule does not replace a presence rule.
// Neither profile selection nor a required field authorises dispatch.
type Usage = Exclude<Faltkrav, '-'>
const variants = new Map<string, readonly string[]>([
  ['Z01', ['Z01L','Z01LK']],
  ['Z02', ['Z02L','Z02LK']],
  ['Z03', ['Z03L','Z03LK','Z03C','Z03-Z25']],
  ['Z04', ['Z04L','Z04LK','Z04C','Z04A','Z04D','Z04-Z25']],
  ['Z05', ['Z05L','Z05LK','Z05C','Z05-Z25']],
  ['Z06', ['Z06E','Z06F','Z06G']],
  ['Z08', ['Z08H','Z08LK']],
  ['Z09', ['Z09B','Z09D','Z09E','Z09F','Z09G']],
  ['Z10', ['Z10M']],
  ['Z13', ['Z13V','Z13VH','Z13S']],
  ['Z14', ['Z14V','Z14VH','Z14N','Z14S']],
  ['Z15', ['Z15V','Z15VH','Z15C','Z15S']],
  ['Z18', ['Z18V','Z18S']],
])

const groups = new Map([
  ['END_USER_GROUP', 'Elanvändare'],
  ['INSTALLATION_GROUP', 'Anläggning'],
  ['INVOICEE_GROUP', 'Fakturamottagare'],
])
const common = new Map<string, Usage>()
function presence(code: string, usage: Usage, fields: string) {
  for (const field of fields.split(' ')) common.set(code + '/' + field, usage)
}
presence('Z02', 'R', '205 217 227 233 260 311 313')
presence('Z03', 'R', '217')
presence('Z04', 'R', '205 217 222 227 233 242 254 260 311 313')
presence('Z04', 'D', '214 218')
presence('Z04', 'O', '220')
presence('Z05', 'R', '205 227 233 260 311 313')
presence('Z06', 'R', '205 222 233 260 311 313')
presence('Z06', 'D', '210')
presence('Z06', 'O', '220')
presence('Z10', 'R', '205 216 217 222 224 260 311 313')
presence('Z10', 'D', '214 218 242 254')
presence('Z14', 'R', '313')
presence('Z15', 'R', '313')

// Where usage varies, list the applicable profiles. All other known
// variants of that code exclude the field. Unknown profiles are never X.
const exceptions = new Map<string, ReadonlyMap<string, Usage>>()
function split(code: string, fields: string, entries: Record<string, Usage>) {
  const values = new Map(Object.entries(entries))
  for (const field of fields.split(' ')) exceptions.set(code + '/' + field, values)
}
split('Z04', '319', { Z04D: 'R' })
split('Z05', '310', { Z05LK: 'D' })
split('Z06', '249', { Z06E: 'O' })
split('Z06', '508 217', { Z06E: 'O', Z06F: 'R', Z06G: 'O' })
split('Z06', '214 218', { Z06E: 'O', Z06F: 'D', Z06G: 'O' })
split('Z06', '306 254 242', { Z06E: 'O', Z06F: 'R', Z06G: 'R' })
split('Z06', '310 229 231 232', { Z06E: 'D' })
split('Z06', 'Elanvändare 227 228 316', { Z06E: 'R' })
split('Z09', '210 211', { Z09D: 'D' })
split('Z09', '216', { Z09B: 'R', Z09E: 'R', Z09F: 'R', Z09G: 'R' })
split('Z09', '217', { Z09F: 'R', Z09G: 'R' })
split('Z09', '310 229 231 232 Fakturamottagare 250 251 252 253 317 318', { Z09E: 'D' })
split('Z09', 'Elanvändare 227 228 316', { Z09E: 'R' })
split('Z13', '321', { Z13S: 'D', Z13V: 'D', Z13VH: 'R' })
split('Z14', '209 302 508 326 217 222 506 513 260 325 Elanvändare 227 228 316 Anläggning 233 234',
  { Z14V: 'R', Z14VH: 'R', Z14S: 'R' })
split('Z14', '321 323 235 236', { Z14V: 'D', Z14VH: 'D', Z14S: 'D' })
split('Z14', '237', { Z14V: 'O', Z14VH: 'O', Z14S: 'O' })

export function prodat27Presence(message: string, field: string, variant?: string) {
  const code = message.trim().toUpperCase()
  if (variant !== undefined && !variants.get(code)?.includes(variant)) {
    throw new Error('PRODAT 27.A kräver en känd variant för meddelandet.')
  }
  const name = groups.get(field) ?? field
  const key = code + '/' + name
  const byVariant = exceptions.get(key)
  const usage: Usage | undefined = byVariant
    ? variant === undefined ? 'D' : byVariant.get(variant) ?? 'X'
    : common.get(key)
  return { name, usage }
}
