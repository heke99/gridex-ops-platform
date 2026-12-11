/** motsägelse: M-01 (sändning): ett SG4-par i PRODAT-APERAK är endast eget
 * RFF+Z07 följt av RFF+LI. Fler referenser för samma objekt ger upprepade SG3
 * med en RFF var, så att LI+LI eller LI före Z07 aldrig sänds. */
export function ownReferenceChunks(refs: readonly string[]): string[][] {
  const z07 = refs.filter(ref => ref.startsWith('RFF+Z07:'))
  const rest = refs.filter(ref => !ref.startsWith('RFF+Z07:'))
  if (z07.length === 1 && rest.length) return [[z07[0], rest[0]], ...rest.slice(1).map(ref => [ref])]
  return refs.map(ref => [ref])
}
