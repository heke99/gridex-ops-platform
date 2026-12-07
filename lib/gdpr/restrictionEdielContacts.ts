// GDPR art. 18 and Ediel contact segments (20261203020095, owner decision 5).
// Data minimisation of a finished EDIFACT message for a restricted customer:
// optional or unsupported CTA/COM that carry personal data are omitted; a
// registered functional contact (mailbox, switchboard) or a market-party
// contact is kept when the message profile allows the segment; a mandatory
// personal contact is kept and reported so approval stops and the case is
// routed. The database (gridex_ediel_restriction_contact_assessment_v1)
// applies the same rules to the stored wire before approval and before send.

export type ContactRequirement = 'R' | 'O' | null
export type ContactSegment = 'CTA' | 'COM'

export type ContactMinimisationInput = {
  /** Requirement of the segment in the message profile for the party group; null = not supported. */
  requirementOf: (segment: ContactSegment, party: string | null) => ContactRequirement
  /** Registered functional contacts of the company (normalised as in ediel_functional_contacts). */
  functionalContacts: readonly string[]
}

export type ContactMinimisationResult = {
  payload: string
  omitted: Array<{ segment: ContactSegment; party: string | null }>
  mandatoryRestricted: Array<{ segment: ContactSegment; party: string | null }>
}

const MARKET_PARTY_GROUPS = new Set(['FR', 'DO', 'Z02', 'MR', 'MS'])
const RESETTING_SEGMENTS = new Set(['LIN', 'UNH', 'UNT', 'UNZ'])

/** Splits on the segment terminator, honouring the release character. */
function splitSegments(raw: string): string[] {
  const segments: string[] = []
  let current = ''
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index]
    if (char === '?' && index + 1 < raw.length) {
      current += char + raw[index + 1]
      index += 1
    } else if (char === "'") {
      segments.push(current)
      current = ''
    } else {
      current += char
    }
  }
  if (current.trim()) segments.push(current)
  return segments
}

function contactValue(segment: string, tag: ContactSegment): string {
  const elements = segment.split('+')
  const value = tag === 'CTA'
    ? (elements[2]?.split(':')[1] || elements[2]?.split(':')[0] || '')
    : (elements[1]?.split(':')[0] ?? '')
  return value.replace(/\?/g, '').trim().toLowerCase()
}

export function minimiseRestrictedContactSegments(raw: string, input: ContactMinimisationInput): ContactMinimisationResult {
  const functional = new Set(input.functionalContacts.map((value) => value.trim().toLowerCase()))
  const omitted: ContactMinimisationResult['omitted'] = []
  const mandatoryRestricted: ContactMinimisationResult['mandatoryRestricted'] = []
  const kept: string[] = []
  let party: string | null = null
  for (const original of splitSegments(raw)) {
    const segment = original.replace(/^[\s\r\n]+/, '')
    const tag = segment.split('+')[0]
    if (tag === 'NAD') party = (segment.split('+')[1] ?? '').toUpperCase() || null
    else if (RESETTING_SEGMENTS.has(tag)) party = null
    if (tag !== 'CTA' && tag !== 'COM') {
      kept.push(original)
      continue
    }
    const value = contactValue(segment, tag)
    const requirement = input.requirementOf(tag, party)
    const isFunctional = functional.has(value) || functional.has(value.replace(/[^0-9+]/g, ''))
    const isMarketParty = party !== null && MARKET_PARTY_GROUPS.has(party)
    if ((isFunctional || isMarketParty) && requirement !== null) {
      kept.push(original)
    } else if (!isFunctional && !isMarketParty && requirement === 'R') {
      kept.push(original)
      mandatoryRestricted.push({ segment: tag, party })
    } else {
      omitted.push({ segment: tag, party })
    }
  }
  if (omitted.length > 0) {
    // Keep UNT consistent: number of segments from UNH to UNT inclusive.
    let start = -1
    for (let index = 0; index < kept.length; index += 1) {
      const tag = kept[index].replace(/^[\s\r\n]+/, '').split('+')[0]
      if (tag === 'UNH') start = index
      if (tag === 'UNT' && start >= 0) {
        const parts = kept[index].split('+')
        parts[1] = String(index - start + 1)
        kept[index] = parts.join('+')
        start = -1
      }
    }
  }
  return { payload: kept.map((segment) => `${segment}'`).join(''), omitted, mandatoryRestricted }
}
