// Corroboration of the public CA only. Neither association is changed.
// A stale directory-cache copy is never counted or used for dispatch.
type Entry = z.infer<typeof entry>
type Id = z.infer<typeof identifier>
type Copy = { row: Entry; owner: Entry; party: string; hash: string }
const partyId = z.string().regex(/^[0-9]{5}$/).refine(id => !['91100','91109','91999','65999'].includes(id))
function confirmedIdentity(actor: string, ids: Id[]) {
  const local = ids.filter(x => x.actor_id === actor)
  if (local.length !== 1) throw Error()
  const party = partyId.parse(local[0].identifier_value)
  if (ids.filter(x => x.identifier_value.trim() === party).length !== 1) throw Error()
  return party
}
function corroborateCopy(row: Entry, certificates: Entry[], actors: Map<string, string | null>,
                         ids: Id[], now: number, root: X509Certificate): Copy {
  const target = partyId.parse(row.ediel_id)
  if (!row.actor_id || actors.has(row.actor_id)) throw Error()
  const party = confirmedIdentity(row.actor_id, ids)
  if (party === target || [...actors.values()].includes(party)) throw Error()
  const leaf = publicCertificate(row.raw_certificate_pem ?? '')
  const hash = sha(leaf.raw)
  const originals = certificates.filter(c => c.actor_id && actors.get(c.actor_id) === target &&
    c.ediel_id === target && (c.fingerprint_sha256?.replaceAll(':','').toLowerCase() === hash ||
      c.serial_number?.toUpperCase() === leaf.serialNumber && c.issuer === leaf.issuer ||
      !!c.raw_certificate_pem && publicCertificate(c.raw_certificate_pem).raw.equals(leaf.raw)))
  const owner = originals[0]
  if (originals.length !== 1 || !owner.actor_id || confirmedIdentity(owner.actor_id, ids) !== target ||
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
