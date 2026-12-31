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
    c.ediel_id === target && c.fingerprint_sha256?.toLowerCase() === hash)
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

async function confirmCacheOrigin(copies: Copy[]) {
  const pairs = new Set<string>()
  const rows = new Map<string,string>()
  const filters = (r: Entry, party: string) =>
    'id.eq.' + r.id + ',actor_id.eq.' + r.actor_id + ',ediel_id.eq.' + r.ediel_id +
    ',fingerprint_sha256.eq.' + r.fingerprint_sha256 + ',metadata->route->>actor_id.eq.' + r.actor_id +
    ',metadata->route->>ediel_id.eq.' + party
  for (const { row, owner, party, hash } of copies) {
    const pair = row.actor_id + '/' + hash
    if (pairs.has(pair)) throw Error()
    pairs.add(pair)
    rows.set(row.id, 'and(' + filters(row, party) +
      ',metadata->>source.eq.directory_cache_sync,metadata->cacheDiagnostics->>edifactPartyId.eq.' + row.ediel_id + ')')
    rows.set(owner.id, 'and(' + filters(owner, partyId.parse(owner.ediel_id)) +
      ',or(metadata->>source.eq.manual_or_scheduled_expisoft_lookup,and(metadata->>source.eq.directory_cache_sync,metadata->cacheDiagnostics->>edifactPartyId.eq.' + owner.ediel_id + ')))')
  }
  // Request only UUIDs. No route details, addresses or metadata leave Postgres.
  const entries = Array.from(rows)
  for (let i=0; i<entries.length; i+=6) {
    const part = entries.slice(i, i+6)
    const { data, error, count } = await actorInventory().select('id', { count:'exact' })
      .eq('environment','production').eq('purpose','encryption').eq('source','expisoft_ldap')
      .eq('metadata->route->>environment','production').is('metadata->route->>company_id',null)
      .or(part.map(([, filter]) => filter).join(',')).order('id')
    if (error || count !== part.length ||
        JSON.stringify(z.array(z.strictObject({id:uuid})).parse(data).map(x=>x.id)) !==
        JSON.stringify(part.map(([id])=>id).sort())) throw Error()
  }
}
