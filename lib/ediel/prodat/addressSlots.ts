// NY.41. Only classify explicit markers. Never split a free-text line on spaces.
function position(value: string) {
  const part = value.trim()
  if (/^box\s+\S/i.test(part)) return 1
  if (/^c\/o/i.test(part)) return 2
  return 0
}

export function singleAddress(value: string): string[] {
  return [...Array(position(value)).fill(''), value]
}

// A declaration can still be corrected. Once reviewed, its exact positions are evidence.
export function declaredAddress(street: string, box = '', careOf = ''): string[] | null {
  const parts = singleAddress(street)
  if (box) {
    if (parts[1] || position(box) === 2) return null
    parts[1] = box
  }
  if (careOf) {
    if (parts[2] || position(careOf) === 1) return null
    parts[1] ??= ''
    parts[2] = careOf
  }
  if (!parts.some(Boolean) || parts.some(p => p === '.' || /^c\/o$/i.test(p) || /[\x00-\x1f\x7f]/.test(p))) return null
  return parts
}

export function checkedAddress(lines: readonly string[] | undefined, value?: string | null) {
  if (!lines) return value ? singleAddress(value) : undefined
  for (const [index, part] of lines.entries()) {
    const expected = position(part)
    if (expected && expected !== index) throw Error('prodat_party_components_invalid')
  }
  return lines
}

export function registeredCareOf(value?: string | null): string | null {
  if (!value?.trim()) return null
  const name = value.trim().replace(/^c\/o\s*/i, '')
  if (!name || /^(?:lgh\b|lägenhet\b|box\s|c\/o)|[\x00-\x1f\x7f]/i.test(name) || name.length > 31) {
    throw Error('registered_address_parts_invalid')
  }
  return 'c/o ' + name
}
