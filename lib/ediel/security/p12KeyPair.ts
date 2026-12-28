import forge from 'node-forge'

/** PFX chains need not put the holder first. Never combine unrelated bags or
 * pick one of several different credentials by retrieval order. */
export function readP12KeyPair(bytes: Buffer, password: string) {
  const bundle = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(bytes.toString('binary')), false, password)
  const bags = (bagType: string) => bundle.getBags({ bagType })[bagType] ?? []
  const keys = [...bags(forge.pki.oids.pkcs8ShroudedKeyBag), ...bags(forge.pki.oids.keyBag)].flatMap(b => b.key ?? [])
  if (keys.length !== 1) throw Error('P12 måste innehålla exakt en privat nyckel.')
  const [privateKey] = keys
  const matching = bags(forge.pki.oids.certBag).flatMap(b => {
    const key = b.cert?.publicKey
    return b.cert && key && 'n' in key && key.n.equals(privateKey.n) && key.e.equals(privateKey.e) ? [b.cert] : []
  })
  if (matching.length !== 1) throw Error('P12 måste innehålla exakt ett matchande certifikat.')
  const [certificate] = matching
  return { privateKey, certificate }
}
