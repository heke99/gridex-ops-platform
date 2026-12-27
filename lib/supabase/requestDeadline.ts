// 25.31: databasanropen saknade egen tidsgräns. Svarade databasen inte höll Node anropet öppet i
// 300 sekunder, lika länge som en hel bakgrundskörning får ta, och efter omförsöket syntes inget fel.
//
// En läsning får 30 s. En skrivning eller funktion får 150 s: några funktioner har själva 120 s på sig i
// databasen, och de ska hinna ge sitt eget svar först. Filer kan vara stora och får också 150 s.
// Avbrottet ser ut som nätfelet det ersätter. Därför gör klienten om läsningar som förut, men aldrig en
// skrivning, och alla som skiljer tillfälliga fel från riktiga känner igen det.
const READ_MS = 30_000
const WRITE_MS = 150_000

export function supabaseDeadlineMs(url: string, method: string): number {
  const read = method === 'GET' || method === 'HEAD'
  return read && !url.includes('/storage/v1/') ? READ_MS : WRITE_MS
}

function timedOut(ms: number): TypeError {
  return new TypeError('fetch failed', { cause: Object.assign(new Error(`Databasen svarade inte inom ${ms / 1000} s`), { code: 'UND_ERR_HEADERS_TIMEOUT' }) })
}

/**
 * keepShared: under en sidvisning slår React ihop lika läsningar, men bara om anropet saknar avbrottssignal.
 * Där slutar vi vänta utan att skicka med någon signal, så att sidan inte ställer samma fråga två gånger.
 */
export async function fetchWithDeadline(input: RequestInfo | URL, init?: RequestInit, options: { keepShared?: boolean } = {}): Promise<Response> {
  const request = input instanceof Request ? input : null
  const ms = supabaseDeadlineMs(request ? request.url : String(input), (init?.method ?? request?.method ?? 'GET').toUpperCase())
  if (options.keepShared) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(timedOut(ms)), ms) })
    try {
      return await Promise.race([fetch(input, init), late])
    } finally {
      clearTimeout(timer)
    }
  }
  const deadline = new AbortController()
  // Får löpa klart efter svarshuvudet: då avbryts också ett svar som stannar halvvägs.
  const timer = setTimeout(() => deadline.abort(timedOut(ms)), ms)
  if (typeof timer === 'object') timer.unref?.()
  const caller = init?.signal ?? request?.signal
  try {
    return await fetch(input, { ...init, signal: caller ? AbortSignal.any([caller, deadline.signal]) : deadline.signal })
  } catch (error) {
    clearTimeout(timer)
    throw error
  }
}
