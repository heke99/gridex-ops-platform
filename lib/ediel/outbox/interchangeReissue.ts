// Omsändning med nytt UNB/0020 (rättningsplanen steg 4, G2-A-OMSANDNING-UNB).
// En omsänd överföring ska ha en ny unik referens i UNB/0020 och samma i
// UNZ/0020; en återanvänd referens ger negativt CONTRL hos mottagaren
// (T 24.A r7 s. 24). Köbara lägen för operatörens omsändning är blocked,
// failed, sent och delivery_uncertain.
/** NY.03: 'sent' prövas av databasen, som kräver motpartens besked att filen saknas och inget svar. */
export const REQUEUEABLE_OUTBOUND_STATUSES = ['blocked', 'failed', 'sent', 'delivery_uncertain'] as const
export type RequeueableOutboundStatus = typeof REQUEUEABLE_OUTBOUND_STATUSES[number]

export function isRequeueableOutboundStatus(status: unknown): status is RequeueableOutboundStatus {
  return typeof status === 'string' && (REQUEUEABLE_OUTBOUND_STATUSES as readonly string[]).includes(status)
}

type Syntax = { component: string; element: string; release: string; segment: string; body: string; prefix: string }

function syntax(raw: string): Syntax {
  if (raw.startsWith('UNA') && raw.length >= 9) {
    return { component: raw[3], element: raw[4], release: raw[6], segment: raw[8], body: raw.slice(9), prefix: raw.slice(0, 9) }
  }
  return { component: ':', element: '+', release: '?', segment: "'", body: raw, prefix: '' }
}

function split(text: string, separator: string, release: string): string[] {
  const parts: string[] = []
  let current = ''
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (char === release && i + 1 < text.length) { current += char + text[i + 1]; i += 1; continue }
    if (char === separator) { parts.push(current); current = ''; continue }
    current += char
  }
  parts.push(current)
  return parts
}

const REFERENCE = /^[A-Za-z0-9]{1,14}$/

/** Läser UNB/0020 och UNZ/0020. Fel om de saknas eller skiljer sig. */
export function readEdifactInterchangeReference(raw: string): string {
  const s = syntax(raw)
  const segments = split(s.body, s.segment, s.release).map((segment) => segment.replace(/^[\r\n]+/, ''))
  const unb = segments.find((segment) => segment.startsWith(`UNB${s.element}`))
  const unz = segments.find((segment) => segment.startsWith(`UNZ${s.element}`))
  const unbRef = unb ? split(unb, s.element, s.release)[5] : undefined
  const unzRef = unz ? split(unz, s.element, s.release)[2] : undefined
  if (!unbRef || !unzRef || unbRef !== unzRef) throw new Error('ediel_interchange_reference_unreadable')
  return unbRef
}

/** Byter UNB/0020 och UNZ/0020 till en ny referens; allt annat är byte för byte oförändrat. */
export function reissueEdifactInterchangeReference(raw: string, newReference: string): string {
  if (!REFERENCE.test(newReference)) throw new Error('ediel_interchange_reference_invalid')
  const previous = readEdifactInterchangeReference(raw)
  if (previous === newReference) throw new Error('ediel_interchange_reference_reused')
  const s = syntax(raw)
  const segments = split(s.body, s.segment, s.release)
  const rewritten = segments.map((segment) => {
    const lead = /^[\r\n]*/.exec(segment)?.[0] ?? ''
    const content = segment.slice(lead.length)
    if (content.startsWith(`UNB${s.element}`)) {
      const elements = split(content, s.element, s.release)
      elements[5] = newReference
      return lead + elements.join(s.element)
    }
    if (content.startsWith(`UNZ${s.element}`)) {
      const elements = split(content, s.element, s.release)
      elements[2] = newReference
      return lead + elements.join(s.element)
    }
    return segment
  })
  return s.prefix + rewritten.join(s.segment)
}

/** En rättelse eller omsändning får aldrig återanvända originalets UNB/0020. */
export function assertNewInterchangeReference(input: { originalReference: string | null | undefined; resendReference: string | null | undefined }): void {
  const resend = input.resendReference?.trim()
  if (!resend) throw new Error('ediel_interchange_reference_unreadable')
  if (input.originalReference?.trim() && input.originalReference.trim() === resend) throw new Error('ediel_interchange_reference_reused')
}

/**
 * Förnyar alla egna referenser som namnrymdstriggern reserverar per avsändare
 * (gridex_ediel_wire_namespace.keys): UNB/0020 (och UNZ), UNH/0062 (och UNT),
 * BGM/1004, varje IDE och RFF+DM. En omsändning är en ny överföring och ett nytt
 * dokument: originalet kan redan ha nått mottagaren, så BGM/IDE återanvänds inte.
 * Samma gamla värde får samma nya värde; allt annat är byte för byte oförändrat.
 */
export function renewEdifactWireReferences(raw: string, allocate: () => string): { rawPayload: string; renewed: Record<string, string> } {
  const s = syntax(raw)
  // Wire references are opaque data, including names inherited by ordinary objects.
  const renewed: Record<string, string> = Object.create(null)
  const fresh = (old: string) => {
    if (!renewed[old]) {
      const value = allocate()
      if (!REFERENCE.test(value) || raw.includes(value) || Object.values(renewed).includes(value)) throw new Error('ediel_interchange_reference_invalid')
      renewed[old] = value
    }
    return renewed[old]
  }
  const setComponent = (element: string, index: number) => {
    const components = split(element, s.component, s.release)
    if (components.length <= index || !components[index]) return element
    components[index] = fresh(components[index])
    return components.join(s.component)
  }
  const rewritten = split(s.body, s.segment, s.release).map((segment) => {
    const lead = /^[\r\n]*/.exec(segment)?.[0] ?? ''
    const elements = split(segment.slice(lead.length), s.element, s.release)
    switch (elements[0]) {
      case 'UNB': if (elements[5]) elements[5] = setComponent(elements[5], 0); break
      case 'UNZ': if (elements[2]) elements[2] = setComponent(elements[2], 0); break
      case 'UNH': if (elements[1]) elements[1] = setComponent(elements[1], 0); break
      case 'UNT': if (elements[2]) elements[2] = setComponent(elements[2], 0); break
      case 'BGM': if (elements[2]) elements[2] = setComponent(elements[2], 0); break
      case 'IDE': if (elements[2]) elements[2] = setComponent(elements[2], 0); break
      case 'RFF': {
        const qualifier = split(elements[1] ?? '', s.component, s.release)
        if (qualifier[0] !== 'DM') return segment
        if (qualifier[1]) elements[1] = setComponent(elements[1], 1)
        else if (elements[2]) elements[2] = setComponent(elements[2], 0)
        break
      }
      default: return segment
    }
    return lead + elements.join(s.element)
  })
  const rawPayload = s.prefix + rewritten.join(s.segment)
  readEdifactInterchangeReference(rawPayload)
  return { rawPayload, renewed }
}
