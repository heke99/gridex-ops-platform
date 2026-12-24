// r4456: NY.32, R5.25
import { parseAiBiTechnicalFile } from '@/lib/ediel/aiListFormat'
import { stockholmLocalToUtc, strictIsoDate } from '@/lib/time/stockholm'

// Operational limit per locked review, independent of the file format.
export const BI_REVIEW_ROWS = 500

type Scope = { companyId: string; environment: string }
type Lookup = Scope & { recipient: string; network: string; validAt: string }
type Point = { area: string; point: string; agency: string }
type Binding = Lookup & { actorId: string; roles: string[]; allowed: number[] }
export type BiPartyLookup = (key: Lookup & { role: 'DDQ' | 'DGI'; points: Point[] }) => Promise<Binding | null>
export type BiPreview = Awaited<ReturnType<typeof previewBiList>>

// Project one received file for review. The date comes from its header, never
// from the upload time. A local point identifier is scoped to its network.
export async function previewBiList(
  input: Scope & { role: string; day: string; payload: string },
  lookup: BiPartyLookup,
) {
  const role = input.role
  if (!input.companyId || (role !== 'DGI' && role !== 'DDQ') || !['test', 'production'].includes(input.environment)) throw new Error('BI scope')
  const day = strictIsoDate(input.day)
  // The format has one header, no embedded line breaks and an optional final newline.
  let rowsSeen = 0
  for (let i=0; i<input.payload.length; i++) {
    if (input.payload[i]==='\n' && i+1<input.payload.length && ++rowsSeen>BI_REVIEW_ROWS) throw new Error('BI row limit')
  }
  const { header, rows } = parseAiBiTechnicalFile(input.payload, 'BI')
  if (!header.validityDate || !/^\d{8}$/.test(header.validityDate) || !rows.length) throw new Error('BI date or rows')
  const date = header.validityDate
  const effective = strictIsoDate(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`)
  const [year, month, dayOfMonth] = effective.split('-').map(Number)
  const key = {
    companyId: input.companyId, environment: input.environment,
    recipient: header.supplierEdielId, network: header.networkEdielId,
    validAt: stockholmLocalToUtc({ year, month, day: dayOfMonth }).toISOString(),
  }
  const sources = new Set<string>()
  const targets = new Set<string>()
  const projection = rows.map(({ columns }) => {
    const [area, point, agency, newArea, newPoint, newAgency, newNetwork] = columns
    if (columns.slice(0, 7).some(value => value !== value.trim()) ||
      Boolean(newPoint) !== Boolean(newAgency) || (newAgency && !['9', '89'].includes(newAgency)) ||
      (newAgency === '9' && !/^\d{18}$/.test(newPoint)) || (newNetwork && !/^\d{5}$/.test(newNetwork))) {
      throw new Error('BI values')
    }
    const before = { point, agency, area, network: key.network }
    const after = { point: newPoint || point, agency: newAgency || agency, area: newArea || area, network: newNetwork || key.network }
    const source = JSON.stringify([agency, point])
    const target = JSON.stringify([after.agency === '89' ? after.network : null, after.agency, after.point])
    if (sources.has(source) || targets.has(target) || JSON.stringify(before) === JSON.stringify(after)) throw new Error('BI conflict')
    sources.add(source)
    targets.add(target)
    return day >= effective ? after : before
  })
  // Check original identities even when the displayed day falls after the change.
  const points = rows.map(({ columns: [area, point, agency] }) => ({ area, point, agency }))
  const party = await lookup({ ...key, role, points })
  const expectedRole = role === 'DGI' ? 'energy_service_company' : 'electricity_supplier'
  if (typeof party?.actorId !== 'string' || !party.actorId.trim() || !Array.isArray(party.roles) ||
    !party.roles.includes(expectedRole) || party.companyId !== key.companyId || party.environment !== key.environment ||
    typeof party.validAt !== 'string' || Date.parse(party.validAt) !== Date.parse(key.validAt) ||
    party.network !== key.network || party.recipient !== key.recipient || !Array.isArray(party.allowed)) {
    throw new Error('BI party')
  }
  const allowed = new Set<number>()
  for (const index of party.allowed) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= rows.length || allowed.has(index)) throw new Error('BI party')
    allowed.add(index)
  }
  return {
    role, environment: input.environment, recipient: key.recipient, effective, day,
    rows: projection.filter((_, index) => allowed.has(index)), needsReview: allowed.size !== rows.length,
  }
}
