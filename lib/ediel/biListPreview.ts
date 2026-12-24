// r4456: NY.32, R5.25
import { parseAiBiTechnicalFile } from '@/lib/ediel/aiListFormat'
import { stockholmLocalToUtc, strictIsoDate } from '@/lib/time/stockholm'

type Scope = { companyId: string; environment: string }
type Lookup = Scope & { recipient: string; network: string; validAt: string }
type Binding = Lookup & { actorId: string; roles: string[] }
export type BiPartyLookup = (key: Lookup) => Promise<Binding | null>
export type BiPreview = Awaited<ReturnType<typeof previewBiList>>

// Project one received file for review. The date comes from its header, never
// from the upload time. A local point identifier is scoped to its network.
export async function previewBiList(
  input: Scope & { role: string; day: string; payload: string },
  lookup: BiPartyLookup,
) {
  const role = input.role === 'DGI' ? 'energy_service_company' : input.role === 'DDQ' ? 'electricity_supplier' : null
  if (!input.companyId || !role || !['test', 'production'].includes(input.environment)) throw new Error('BI scope')
  const day = strictIsoDate(input.day)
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
  const party = await lookup(key)
  if (!party?.actorId || !party.roles.includes(role) || party.companyId !== key.companyId ||
    party.environment !== key.environment || Date.parse(party.validAt) !== Date.parse(key.validAt) ||
    party.network !== key.network || party.recipient !== key.recipient) throw new Error('BI party')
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
  return { role: input.role, environment: input.environment, recipient: key.recipient, effective, day, rows: projection }
}
