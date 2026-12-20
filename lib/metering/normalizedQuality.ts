// UTILTS F520 describes one observation. The same numbers from other
// importers have no established meaning here. 56 alone says nothing about
// approval for final billing, which requires independent source evidence.
export function normalizedEstimateKind(row: {
  source_type: string | null
  quality_status: string | null
}): 'temporary' | 'calculated' | null {
  const quality = String(row.quality_status ?? '').toLowerCase()
  if (row.source_type === 'ediel_utilts') {
    if (quality === '21') return 'temporary'
    if (quality === '56') return 'calculated'
  }
  switch (quality) {
    case 'temporary':
    case 'temp':
    case 'preliminary':
      return 'temporary'
    case 'estimated':
    case 'calculated':
      return 'calculated'
    default:
      return null
  }
}
