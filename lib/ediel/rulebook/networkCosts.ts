const valid = (value: string) => typeof value === 'string' && value.length > 0 && value.trim() === value

type Statistic = {
  company: string
  event: string
  kind: 'sent' | 'signed' | 'requested' | 'permitted' | 'series'
  authorized: boolean
}

// Allowlist projection for API, export and totals over a preselected reporting period.
export function supplierActivityCounts(company: string, activities: readonly Statistic[]) {
  const counts = { sent: 0, signed: 0, requested: 0, permitted: 0, series: 0 }
  const seen = new Set<string>()
  for (const a of activities) {
    if (!a || !valid(company) || a.company !== company || a.authorized !== true ||
      !valid(a.event) || typeof a.kind !== 'string' || !Object.hasOwn(counts, a.kind)) continue
    const key = JSON.stringify([a.kind, a.event])
    if (seen.has(key)) continue
    seen.add(key)
    counts[a.kind]++
  }
  return counts
}
