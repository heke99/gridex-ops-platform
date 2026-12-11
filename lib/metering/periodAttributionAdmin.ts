import type { SupabaseClient } from '@supabase/supabase-js'

// Plattformsadministrationens vy över periodkopplingen av mätvärden (steg 9,
// ägarbeslut 2026-12-10). Läget 'aktiv' slås på per bolag av plattformsadmin
// efter mätning i läget 'logg'. Databasfunktionerna kräver plattformsadmin och
// skriver revisionsloggen; anropen görs med användarens egen session.

export type PeriodAttributionMode = 'logg' | 'aktiv'

export type PeriodAttributionOverviewRow = {
  companyId: string
  companyName: string | null
  mode: PeriodAttributionMode
  changedAt: string | null
  wouldQuarantine: number
  wouldRestamp: number
  affectedPoints: number
  quarantinedValues: number
}

type RawOverviewRow = {
  company_id: string
  mode: string
  changed_at: string | null
  would_quarantine: number | string | null
  would_restamp: number | string | null
  affected_points: number | string | null
  quarantined_values: number | string | null
}

const count = (value: number | string | null) => Number(value ?? 0) || 0

export function parsePeriodAttributionMode(value: unknown): PeriodAttributionMode | null {
  return value === 'logg' || value === 'aktiv' ? value : null
}

export async function listPeriodAttributionOverview(supabase: SupabaseClient): Promise<PeriodAttributionOverviewRow[]> {
  const { data, error } = await supabase.rpc('gridex_metering_period_attribution_overview_v1')
  if (error) throw error
  const rows = (data ?? []) as RawOverviewRow[]
  const ids = rows.map((row) => row.company_id)
  const names = new Map<string, string | null>()
  if (ids.length) {
    const companies = await supabase.from('companies').select('id,name').in('id', ids)
    if (companies.error) throw companies.error
    for (const company of (companies.data ?? []) as Array<{ id: string; name: string | null }>) names.set(company.id, company.name)
  }
  return rows.map((row) => ({
    companyId: row.company_id,
    companyName: names.get(row.company_id) ?? null,
    mode: parsePeriodAttributionMode(row.mode) ?? 'logg',
    changedAt: row.changed_at,
    wouldQuarantine: count(row.would_quarantine),
    wouldRestamp: count(row.would_restamp),
    affectedPoints: count(row.affected_points),
    quarantinedValues: count(row.quarantined_values),
  }))
}

export async function setPeriodAttributionMode(
  supabase: SupabaseClient,
  input: { companyId: string; mode: PeriodAttributionMode; note: string },
): Promise<void> {
  const note = input.note.trim()
  if (note.length < 10 || note.length > 500) throw new Error('Ange en motivering på 10–500 tecken.')
  const { error } = await supabase.rpc('gridex_set_metering_period_attribution_mode_v1', {
    p_company_id: input.companyId,
    p_mode: input.mode,
    p_note: note,
  })
  if (error) throw error
}
