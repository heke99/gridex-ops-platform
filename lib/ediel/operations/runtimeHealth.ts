import { supabaseService } from '@/lib/supabase/service'

export type RuntimeHealthStatus = 'healthy' | 'warning' | 'critical'

/**
 * Tiden enligt en annan dator: Date-huvudet i ett svar från databastjänsten. Huvudet har hela
 * sekunder, så värdet läggs mitt i sekunden och jämförs med mitten av anropet.
 */
async function measureAgainstExternalClock(): Promise<{ reference: Date; measuredAt: Date } | null> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  if (!base) return null
  try {
    const sent = Date.now()
    const response = await fetch(new URL('/auth/v1/health', base), {
      method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(5_000),
    })
    const received = Date.now()
    const date = Date.parse(response.headers.get('date') ?? '')
    if (!Number.isFinite(date)) return null
    return { reference: new Date(date + 500), measuredAt: new Date((sent + received) / 2) }
  } catch {
    return null
  }
}

export async function recordSystemClockHealth(input?: {
  companyId?: string | null
  environmentType?: string | null
  referenceTimestamp?: string | null
  actorUserId?: string | null
}) {
  const external = input?.referenceTimestamp ? null : await measureAgainstExternalClock()
  const now = external?.measuredAt ?? new Date()
  const provided = input?.referenceTimestamp ? new Date(input.referenceTimestamp) : null
  const reference = provided && !Number.isNaN(provided.getTime()) ? provided : external?.reference ?? null
  const measuredOffsetMs = reference ? Math.round(now.getTime() - reference.getTime()) : null
  const absOffset = Math.abs(measuredOffsetMs ?? 0)
  // Utan en yttre tid går klockan inte att bedöma. Det är en varning, aldrig ett godkänt värde.
  const status: RuntimeHealthStatus =
    measuredOffsetMs === null ? 'warning' : absOffset > 120_000 ? 'critical' : absOffset > 30_000 ? 'warning' : 'healthy'

  const { data, error } = await supabaseService
    .from('ediel_runtime_health_checks')
    .insert({
      company_id: input?.companyId ?? null,
      environment_type: input?.environmentType ?? null,
      check_type: 'time_sync',
      status,
      measured_offset_ms: measuredOffsetMs,
      reference_source: input?.referenceTimestamp ? 'provided_reference' : external ? 'external_http_date' : 'unavailable',
      details: {
        serverTimestamp: now.toISOString(),
        referenceTimestamp: reference?.toISOString() ?? null,
      },
      checked_by: input?.actorUserId ?? null,
    })
    .select('*')
    .single()

  if (error) throw error
  return data
}

export async function getLatestSystemClockHealth(input?: {
  companyId?: string | null
  environmentType?: string | null
}) {
  let query = supabaseService
    .from('ediel_runtime_health_checks')
    .select('*')
    .eq('check_type', 'time_sync')
    // Äldre rader jämförde servern med sig själv och säger inget om klockan.
    .or('reference_source.is.null,reference_source.neq.runtime_clock')
    .order('checked_at', { ascending: false })
    .limit(1)

  // Klockan är gemensam för hela plattformen. Plattformens mätning gäller därför alla bolag.
  if (input?.companyId) query = query.or(`company_id.eq.${input.companyId},company_id.is.null`)
  if (input?.environmentType) query = query.eq('environment_type', input.environmentType)

  const { data, error } = await query.maybeSingle()
  if (error) throw error
  return data
}
