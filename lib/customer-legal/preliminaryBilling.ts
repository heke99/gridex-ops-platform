// G2-PRELFAKT-8M. Bevakningen från första uppskattade perioden ger en
// kontrollsignal. Den styrker inte tidpunkten för senaste faktura på mätvärden.
import { instant } from '@/lib/ediel/rules/tid'
import { stockholmDateForInstant, strictIsoDate } from '@/lib/time/stockholm'
import { supabaseService } from '@/lib/supabase/service'
import { scopedSelect, scopedUpdate } from '@/lib/customer-legal/db'
import { preliminaryBillingAdjustment } from '@/lib/customer-legal/obligations'

export const PRELIMINARY_BILLING_LIMIT_WARNING =
  'preliminary_billing_limit_exceeded: Kontrollera kundavtalet och senaste fakturan med uppmätta värden. Om mer än åtta månader gått och Elhandel 2025 K punkt 3.5 gäller, pröva delperiodspriserna, 15 % av faktureringsskillnaden samt kostnads- och räntefri avbetalning. Ändra inte förbrukningen.'

type Watch = { id: string; occurred_on: string }

async function openWatch(companyId: string, customerId: string, meteringPointId: string): Promise<Watch | null> {
  const { data, error } = await scopedSelect(companyId, 'customer_legal_records', 'id,occurred_on')
    .eq('customer_id', customerId).eq('metering_point_id', meteringPointId)
    .eq('kind', 'preliminary_billing_watch').is('closed_at', null).order('occurred_on', { ascending: true }).limit(1).maybeSingle()
  if (error) throw error
  return (data as Watch | null) ?? null
}

/** Öppnar bevakningen vid första uppskattningen och returnerar en möjlig procentsats för avtalsprövning. */
export async function trackPreliminaryBilling(input: {
  companyId: string
  customerId: string
  meteringPointId: string
  periodStart: string
}): Promise<{ reductionPercent: 0 | 15; consecutiveMonths: number; warning: string | null }> {
  const periodDay = input.periodStart.includes('T')
    ? stockholmDateForInstant(instant(input.periodStart).iso)
    : strictIsoDate(input.periodStart, 'periodStart')
  let watch = await openWatch(input.companyId, input.customerId, input.meteringPointId)
  if (!watch) {
    const { error } = await (supabaseService.rpc as unknown as (n: string, a: Record<string, unknown>) => PromiseLike<{ error: { message?: string } | null }>)(
      'gridex_record_customer_legal_event_v1', {
        p_company_id: input.companyId, p_kind: 'preliminary_billing_watch',
        p_record: { customerId: input.customerId, meteringPointId: input.meteringPointId, occurredOn: periodDay,
          details: { firstPreliminaryPeriodStart: periodDay }, legalBasis: 'Prövning av Elhandel 2025 K punkt 3.5 när villkoret gäller' },
        p_actor_user_id: null,
      })
    if (error) throw new Error(error.message ?? 'preliminary_billing_watch_failed')
    watch = { id: '', occurred_on: periodDay }
  }
  const adjustment = preliminaryBillingAdjustment(String(watch.occurred_on).slice(0, 10), periodDay)
  return { reductionPercent: adjustment.reductionPercent, consecutiveMonths: adjustment.consecutiveMonths, warning: adjustment.exceeded ? PRELIMINARY_BILLING_LIMIT_WARNING : null }
}

/** Kvalificerade mätvärden finns: bevakningen stängs så att nästa uppskattning börjar om. */
export async function closePreliminaryBillingWatch(input: { companyId: string; customerId: string; meteringPointId: string }): Promise<void> {
  const { error } = await scopedUpdate(input.companyId, 'customer_legal_records', { closed_at: new Date().toISOString() })
    .eq('customer_id', input.customerId).eq('metering_point_id', input.meteringPointId)
    .eq('kind', 'preliminary_billing_watch').is('closed_at', null)
  if (error) throw error
}
