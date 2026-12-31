import 'server-only'
import { createHash, X509Certificate } from 'node:crypto'
import { z } from 'zod'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { supabaseService } from '@/lib/supabase/service'
import type { EdielIssuerCandidate } from './issuerCandidates'

const uuid = z.string().uuid()
const text = z.string().nullable()
const owner = z.object({
  platform_market_actor_id: uuid, ediel_id: text, is_electricity_grid_owner_scope: z.literal(true),
  has_grid_owner_role: z.literal(true), is_gas_actor: z.literal(false), is_dummy_or_test_actor: z.literal(false),
}).strict()
const identifier = z.object({
  id: uuid, actor_id: uuid, identifier_type: z.string().regex(/^(edielid|ediel_id|ediel)$/i), identifier_value: z.string(),
  is_verified: z.boolean().optional(), valid_from: text.optional(), valid_to: text.optional(),
}).strict()
const entry = z.object({
  id: uuid, actor_id: uuid.nullable(), ediel_id: text, environment: z.literal('production'), purpose: z.literal('encryption'),
  certificate_type: z.string(), updated_at: text.optional(), serial_number: text.optional(), source: text.optional(), status: z.string(), valid_from: text, valid_to: text,
  fingerprint_sha256: text, raw_certificate_pem: text, issuer: text,
}).strict()

type Page = PromiseLike<{ data: unknown; count: number | null; error: unknown }>
async function all<T>(schema: z.ZodType<T>, key: (value: T) => string, fetch: (from: number, to: number) => Page) {
  const rows: T[] = []
  let total: number | undefined
  let previous = ''
  do {
    const { data, count, error } = await fetch(rows.length, rows.length + 499)
    if (error || count === null || !Number.isSafeInteger(count) || count < 1 ||
        (total !== undefined && count !== total)) throw Error()
    total = count
    const page = z.array(schema).min(1).max(500).parse(data)
    for (const row of page) {
      const current = key(row)
      if (current <= previous) throw Error()
      previous = current
      rows.push(row)
    }
  } while (rows.length < total)
  if (total !== rows.length) throw Error()
  return rows
}

// No tenant certificates, names, mail, secrets or operator-supplied query parameters.
function actorInventory() {
  // service-role-undantag PLATTFORMSTABELL_UTAN_COMPANY_ID: Publika mottagarcertifikat ligger i aktörskatalogen utan bolagskolumn.
  return supabaseService.from('platform_actor_certificates')
}
async function inventory() {
  // service-role-undantag PLATTFORMSTABELL_UTAN_COMPANY_ID: Elmarknad och nätägarroll kommer från den gemensamma aktörsvyn utan bolagskolumn.
  const owners = await all(owner, row => row.platform_market_actor_id, (from, to) =>
    supabaseService.from('actor_electricity_scope_classification_v')
      .select('platform_market_actor_id,ediel_id,is_electricity_grid_owner_scope,has_grid_owner_role,is_gas_actor,is_dummy_or_test_actor', { count: 'exact' })
      .eq('is_electricity_grid_owner_scope', true)
      .not('ediel_id', 'in', '(91100,91109,91999,65999,123456)')
      .order('platform_market_actor_id').range(from, to))
  // Classification is only a selection hint. The portal may have an EL
  // role in the view. Reject an unexpected result even without any leaf.
  if (owners.some(row => !row.ediel_id || ['91100', '91109', '91999', '65999', '123456'].includes(row.ediel_id.trim())))
    throw Error()
  // The classification view projects max(identifier_value). Cross-check the
  // underlying Ediel identifiers so that a second identity cannot be hidden.
  // service-role-undantag PLATTFORMSTABELL_UTAN_COMPANY_ID: Kopplingen mellan aktör och Ediel-id är gemensam och saknar bolagskolumn.
  const identifiers = await all(identifier, row => row.id, (from, to) =>
    supabaseService.from('platform_actor_identifiers')
      .select('id,actor_id,identifier_type,identifier_value,is_verified,valid_from,valid_to', { count: 'exact' })
      .or('identifier_type.ilike.edielid,identifier_type.ilike.ediel_id,identifier_type.ilike.ediel')
      .order('id').range(from, to))

  const certificates = await all(entry, row => row.id, (from, to) =>
    actorInventory()
      .select('id,actor_id,ediel_id,environment,purpose,certificate_type,status,valid_from,valid_to,updated_at,serial_number,source,fingerprint_sha256,raw_certificate_pem,issuer', { count: 'exact' })
      .eq('environment', 'production').eq('purpose', 'encryption').order('id').range(from, to))
  return { owners, identifiers, certificates }
}

const v3 = 'C=SE\nO=Expisoft AB\nCN=EDIEL CA v3'
const v2 = 'C=SE\nO=Steria AB\nCN=EDIEL CA v2'
const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const current = (cert: X509Certificate, now: number) => Date.parse(cert.validFrom) <= now && now < Date.parse(cert.validTo)
function publicCertificate(input: string) {
  if (!input || input.length > 1_048_576) throw Error()
  const cert = new X509Certificate(input)
  if (cert.toString().replace(/\s/g, '') !== input.replace(/\s/g, '')) throw Error()
  return cert
}

function checkCandidate(candidate: EdielIssuerCandidate, now: number) {
  const root = publicCertificate(candidate.certificatePem)
  if (candidate.version !== 'v3' || candidate.subject !== v3 || candidate.issuer !== v3 ||
      root.subject !== v3 || root.issuer !== v3 || !root.ca || !current(root, now) ||
      !root.checkIssued(root) || !root.verify(root.publicKey) || sha(root.raw) !== candidate.sha256 ||
      root.raw.toString('base64') !== candidate.rootDerBase64 ||
      Date.parse(candidate.validFrom) !== Date.parse(root.validFrom) || Date.parse(candidate.validTo) !== Date.parse(root.validTo))
    throw Error()
  return root
}

// Corroboration of the public CA only. Neither association is changed.
// A stale directory-cache copy is never counted or used for dispatch.
type Entry = z.infer<typeof entry>
type Id = z.infer<typeof identifier>
type Copy = { row: Entry; owner: Entry; party: string; hash: string }
const partyId = z.string().regex(/^[0-9]{5}$/).refine(id => !['91100','91109','91999','65999'].includes(id))
function confirmedIdentity(actor: string, ids: Id[], now: number) {
  const local = ids.filter(x => x.actor_id === actor)
  if (local.length !== 1) throw Error()
  const [{ is_verified, valid_from, valid_to }] = local
  const today = currentStockholmCalendarDate(new Date(now))
  if (is_verified !== true || (valid_from !== null && z.iso.date().parse(valid_from) > today) ||
      (valid_to !== null && z.iso.date().parse(valid_to) < today)) throw Error()
  const party = partyId.parse(local[0].identifier_value)
  if (ids.filter(x => x.identifier_value.trim() === party).length !== 1) throw Error()
  return party
}
function corroborateCopy(row: Entry, certificates: Entry[], actors: Map<string, string | null>,
                         ids: Id[], now: number, root: X509Certificate): Copy {
  const target = partyId.parse(row.ediel_id)
  if (!row.actor_id || actors.has(row.actor_id)) throw Error()
  const party = confirmedIdentity(row.actor_id, ids, now)
  if (party === target || [...actors.values()].includes(party)) throw Error()
  const leaf = publicCertificate(row.raw_certificate_pem ?? '')
  const hash = sha(leaf.raw)
  const originals = certificates.filter(c => c.actor_id && actors.get(c.actor_id) === target &&
    c.ediel_id === target && (c.fingerprint_sha256?.replaceAll(':','').toLowerCase() === hash ||
      c.serial_number?.toUpperCase() === leaf.serialNumber && c.issuer === leaf.issuer ||
      !!c.raw_certificate_pem && publicCertificate(c.raw_certificate_pem).raw.equals(leaf.raw)))
  const owner = originals[0]
  if (originals.length !== 1 || !owner.actor_id || confirmedIdentity(owner.actor_id, ids, now) !== target ||
      !leaf.raw.equals(publicCertificate(owner.raw_certificate_pem ?? '').raw) || leaf.ca ||
      !/^[0-9A-F]+$/.test(leaf.serialNumber)) throw Error()
  // The legacy issuer is not being approved here. Accept only historical,
  // already expired v2 copies. Every current v3 copy must independently verify.
  if (leaf.issuer === v2) {
    if (!(Date.parse(leaf.validTo) <= now && owner.status === 'expired')) throw Error()
  } else if (leaf.issuer !== v3 || !current(leaf, now) || !leaf.checkIssued(root) || !leaf.verify(root.publicKey)
      || !['valid','expires_soon'].includes(owner.status)) throw Error()
  for (const c of [row, owner]) {
    if (c.certificate_type !== 'smime' || c.issuer !== leaf.issuer || c.status !== owner.status ||
        c.serial_number?.toUpperCase() !== leaf.serialNumber || c.source !== 'expisoft_ldap' ||
        c.fingerprint_sha256?.toLowerCase() !== hash ||
        Date.parse(c.valid_from ?? '') !== Date.parse(leaf.validFrom) ||
        Date.parse(c.valid_to ?? '') !== Date.parse(leaf.validTo)) throw Error()
  }
  return { row, owner, party, hash }
}

// Use typed JSONB conditions on the database. Only the matching UUID
// returns. A redacted, unversioned or incomplete record cannot be relied on.
async function confirmCacheOrigin(copies: Copy[]) {
  const pairs = new Set<string>()
  const rows = new Map<string,{ record: Entry; party: string; copy: boolean }>()
  for (const { row, owner, party, hash } of copies) {
    const pair = row.actor_id + '/' + hash
    if (pairs.has(pair)) throw Error()
    pairs.add(pair)
    rows.set(row.id, {record:row, party, copy:true})
    rows.set(owner.id, {record:owner, party:partyId.parse(owner.ediel_id), copy:false})
  }
  async function check(item: {record:Entry; party:string; copy:boolean}) {
    const { record:r, party, copy } = item
    const actor = uuid.parse(r.actor_id), target = partyId.parse(r.ediel_id)
    const version = z.iso.datetime({offset:true}).parse(r.updated_at)
    async function exact(mode:'directory_cache_sync'|'manual_or_scheduled_expisoft_lookup') {
      const match = actorInventory().select('id', { count:'exact' })
        .eq('id',r.id).eq('actor_id',actor).eq('ediel_id',target)
        .eq('environment','production').eq('purpose','encryption').eq('source','expisoft_ldap')
        .eq('updated_at',version).eq('fingerprint_sha256',z.string().regex(/^[A-Fa-f0-9]{64}$/).parse(r.fingerprint_sha256))
        .is('metadata->ownerEdielId',null).is('metadata->routeId',null)
        .contains('metadata',{source:mode,route:{actor_id:actor, ediel_id:party, environment:'production',company_id:null}})
      const { data,error,count } = await (mode==='directory_cache_sync'
        ? match.contains('metadata',{cacheDiagnostics:{edifactPartyId:target}})
        : match.is('metadata->cacheDiagnostics',null))
      if (error || count === null || !Array.isArray(data) || count !== data.length) throw Error()
      if (count === 0) return false
      if (count !== 1 || z.tuple([z.strictObject({id:uuid})]).parse(data)[0].id !== r.id) throw Error()
      return true
    }
    if (!copy && await exact('manual_or_scheduled_expisoft_lookup')) return 'manual'
    if (await exact('directory_cache_sync')) return 'cache'
    throw Error()
  }
  const entries = Array.from(rows.values())
  const origins: string[] = []
  for (let i=0; i<entries.length; i+=6) origins.push(...await Promise.all(entries.slice(i,i+6).map(check)))
  return origins
}

async function evidence(candidate: EdielIssuerCandidate) {
  const { owners, identifiers, certificates } = await inventory()
  const now = Date.now()
  const root = checkCandidate(candidate, now)
  const actors = new Map(owners.map(o => [o.platform_market_actor_id, o.ediel_id]))
  const ownerIds = new Set(actors.values())
  const copies: Copy[] = []
  const proof: string[][] = []
  const seen = new Set<string>()
  for (const row of certificates) {
    // A completely empty lookup receipt is not a leaf. It contributes no
    // issuer evidence and cannot authorize a plaintext transport decision.
    if (row.certificate_type === 'unknown' && row.status === 'missing' && row.raw_certificate_pem === null &&
        row.fingerprint_sha256 === null && row.valid_from === null && row.valid_to === null && row.issuer === null)
      continue
    if (!row.actor_id || !actors.has(row.actor_id)) {
      if (row.ediel_id && ownerIds.has(row.ediel_id)) copies.push(corroborateCopy(row, certificates, actors, identifiers, now, root))
      continue
    }
    if (row.status === 'missing') throw Error()
    const leaf = publicCertificate(row.raw_certificate_pem ?? '')
    if (!current(leaf, now) || leaf.issuer === v2) continue
    const id = actors.get(row.actor_id)
    if (!id || id !== row.ediel_id || !/^[0-9]{5}$/.test(id) || ['91100', '91109', '91999', '65999'].includes(id))
      throw Error()
    const matches = identifiers.filter(i => i.actor_id === row.actor_id || i.identifier_value.trim() === id)
    if (matches.length !== 1 || matches[0].actor_id !== row.actor_id || matches[0].identifier_value !== id) throw Error()

    const hash = sha(leaf.raw)
    const key = row.actor_id + '/' + hash
    if (seen.has(key) || row.certificate_type !== 'smime' || !['valid', 'expires_soon'].includes(row.status) ||
        Date.parse(row.valid_from ?? '') !== Date.parse(leaf.validFrom) || Date.parse(row.valid_to ?? '') !== Date.parse(leaf.validTo) ||
        row.fingerprint_sha256?.replaceAll(':', '').toLowerCase() !== hash ||
        leaf.ca || leaf.issuer !== v3 || !leaf.checkIssued(root) || !leaf.verify(root.publicKey)) throw Error()
    seen.add(key)
    proof.push([row.id, row.actor_id, id, hash])
  }
  if (!proof.length) throw Error()
  if (copies.length) {
    const origins = await confirmCacheOrigin(copies)
    const associations = new Set(copies.flatMap(x => [x.row.actor_id,x.owner.actor_id]))
    const identities = identifiers.filter(i => associations.has(i.actor_id)).map(i =>
      [i.id, i.actor_id, i.identifier_type, i.identifier_value, i.is_verified, i.valid_from, i.valid_to])
    const disputed = copies.map(({row, owner, party, hash}) =>
      [row.id, row.actor_id, party, owner.id, owner.actor_id, owner.ediel_id, hash, row.status, row.updated_at, owner.updated_at])
    return { count: proof.length, heldCopies: copies.length,
      digest: sha(JSON.stringify(['gridex/issuer-inventory/v2', candidate.sha256, proof, disputed, origins, identities])) }
  }
  return { count: proof.length, digest: sha(JSON.stringify(['gridex/issuer-inventory/v1', candidate.sha256, proof])) }
}

/** Called only after superadmin and P12 verification with the current server-read
 * candidate. Counts signed v3 leaves per actor, never transfers an association
 * across a shared address. This is corroboration, not PKIX, revocation status,
 * verified electricity role, independent root verification, a trust decision
 * or permission to send. */
export async function readV3InventoryProof(candidate: EdielIssuerCandidate): Promise<{ count: number; digest: string; heldCopies?: number } | null> {
  try {
    checkCandidate(candidate, Date.now())
    const first = await evidence(candidate)
    const second = await evidence(candidate)
    return first.digest === second.digest && first.count === second.count ? second : null
  } catch {
    return null
  }
}
