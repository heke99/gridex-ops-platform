// G2-PRELFAKT-8M. Bevakningen från första uppskattade perioden ger en
// kontrollsignal. Den styrker inte tidpunkten för senaste faktura på mätvärden.
import { instant } from '@/lib/ediel/rules/tid'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { supabaseService } from '@/lib/supabase/service'
import { scopedSelect } from '@/lib/customer-legal/db'
import { preliminaryBillingAdjustment } from '@/lib/customer-legal/obligations'

export const PRELIMINARY_BILLING_LIMIT_WARNING =
  'preliminary_billing_limit_exceeded: Kontrollera kundavtalet och senaste fakturan med uppmätta värden. Om mer än åtta månader gått och Elhandel 2025 K punkt 3.5 gäller, pröva delperiodspriserna, 15 % av faktureringsskillnaden samt kostnads- och räntefri avbetalning. Ändra inte förbrukningen.'

type WatchScope = {
  companyId: string
  customerId: string
  meteringPointId: string
  contractId: string
  supplyPeriodId: string
}

// instant validerar även zon och kalenderdatum. Date bevarar bara de tre första decimalerna.
function watchInstant(value: string): string {
  const utc = instant(value).iso
  const fraction = /\.(\d{1,6})/.exec(value)?.[1] ?? ''
  return utc.slice(0, -1) + fraction.padEnd(6, '0').slice(3) + 'Z'
}

async function openWatch(scope: WatchScope, legacy: boolean): Promise<string | null> {
  const query = scopedSelect(scope.companyId, 'customer_legal_records', 'occurred_on')
    .eq('customer_id', scope.customerId).eq('metering_point_id', scope.meteringPointId)
    .eq('kind', 'preliminary_billing_watch').is('closed_at', null)
  const scoped = legacy
    ? query.is('contract_id', null)
    : query.eq('contract_id', scope.contractId).eq('details->>supplyPeriodId', scope.supplyPeriodId)
  const { data, error } = await scoped.order('occurred_on', { ascending: true }).limit(1).maybeSingle()
  if (error) throw error
  return (data as { occurred_on: string } | null)?.occurred_on ?? null
}

/** Bevaka första uppskattningen per avtal och leveransperiod. Stängning kräver styrkt fakturaunderlag. */
export async function trackPreliminaryBilling(input: WatchScope & {
  periodStart: string
  periodEnd: string
}): Promise<{ reductionPercent: 0 | 15; consecutiveMonths: number; warning: string | null }> {
  if (![input.companyId, input.customerId, input.meteringPointId, input.contractId, input.supplyPeriodId]
    .every(value => typeof value === 'string' && value.trim())) throw new Error('preliminary_billing_watch_scope_missing')
  const watchStart = watchInstant(input.periodStart)
  const watchEnd = watchInstant(input.periodEnd)
  if (watchEnd <= watchStart) throw new Error('preliminary_billing_watch_invalid_interval')
  const periodDay = stockholmDateForInstant(watchStart)
  // Låt det låsta kommandot registrera exakt detta intervall även när äldre luckor är öppna.
  const { data, error } = await (supabaseService.rpc as unknown as (n: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>)(
    'gridex_record_customer_legal_event_v1', {
      p_company_id: input.companyId, p_kind: 'preliminary_billing_watch',
      p_record: { customerId: input.customerId, contractId: input.contractId, meteringPointId: input.meteringPointId, occurredOn: periodDay,
        details: { firstPreliminaryPeriodStart: periodDay, watchStart, watchEnd, supplyPeriodId: input.supplyPeriodId },
        legalBasis: 'Prövning av Elhandel 2025 K punkt 3.5 när villkoret gäller' },
      p_actor_user_id: null,
    })
  if (error || !data) throw new Error(error?.message ?? 'preliminary_billing_watch_failed')
  const [first, legacy] = await Promise.all([openWatch(input, false), openWatch(input, true)])
  // Avtalslösa bevakningar får bara bidra till varningssignalen, aldrig bindas om eller stängas här.
  const boundStart = first ?? periodDay
  const warningStart = legacy && legacy < boundStart ? legacy : boundStart
  const adjustment = preliminaryBillingAdjustment(warningStart, periodDay)
  return { reductionPercent: adjustment.reductionPercent, consecutiveMonths: adjustment.consecutiveMonths, warning: adjustment.exceeded ? PRELIMINARY_BILLING_LIMIT_WARNING : null }
}
