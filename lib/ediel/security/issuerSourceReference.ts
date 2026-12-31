// A reference records where the superadmin obtained the independent value.
// Matching a format alone never establishes trust in the certificate.
export function isIndependentIssuerSource(source:string, sources:readonly string[]) {
  const text=source.trim()
  if(text.length<10 || text.length>500 || /[\p{Cc}\p{Cf}]/u.test(source)) return false
  const normalize=(s:string)=>decodeURIComponent(s).normalize('NFKC').toLowerCase().replace(/\s+/g,' ')
  // The genitive is ordinary Swedish: "Expisofts support".
  try {
    const value=normalize(text)
    if(!/\b(?:expisoft|steria)s?\b/i.test(text) ||
       !/[\p{L}\p{N}]{3}/u.test(value.replace(/\b(?:expisofts?|sterias?|abs?)\b/g,''))) return false
    if(/[\p{Cc}\p{Cf}]|ldap|sodir01|-----begin|\.p(?:12|fx)|privat(?:e)?[ _-]?(?:nyckel|key)|lösenord|password|secret|token|[a-z0-9+/]{64}|(?:[0-9a-f]{2}[: ]?){32}|%[0-9a-f]{2}/u.test(value)) return false
    return !sources.some(url=>value.includes(normalize(url).split(/[?#]/)[0].trim().replace(/\/+$/,'')))
  } catch { return false }
}
