// Ett E66 som aldrig fick APERAK: larmar bevakningen av svarsfrister handläggaren? Bara påhittade uppgifter.
import { it, expect } from 'vitest'
import { checkAckDeadlines } from '@/lib/ediel/sla/checkAckDeadlines'
import { fall, lit, sql } from './miljo'
it('TYST-E66', async () => { const t = fall('TYST-E66'); await t.kor(async () => {
  const m = sql<{ id: string; bolag: string; mott: string; anv: string }>(`SELECT to_jsonb(x) FROM (SELECT m.id,m.company_id bolag,m.created_at mott,(SELECT user_id FROM public.company_memberships c WHERE c.company_id=m.company_id LIMIT 1) anv FROM public.ediel_messages m WHERE m.direction='inbound' AND m.message_code='E66' AND EXISTS(SELECT FROM public.ediel_sla_timers s WHERE s.ediel_message_id=m.id AND s.timer_type='aperak_due') AND NOT EXISTS(SELECT FROM public.ediel_messages a WHERE a.related_message_id=m.id AND a.message_family IN('APERAK','UTILTS_ERR')) ORDER BY m.created_at DESC LIMIT 1) x`)
  const om = (min: number) => new Date(Date.parse(m.mott) + min * 60000).toISOString()
  const lage = () => sql(`SELECT jsonb_build_object('klocka',(SELECT status FROM public.ediel_sla_timers WHERE ediel_message_id=${lit(m.id)} AND timer_type='aperak_due'),'uppgifter',(SELECT coalesce(jsonb_agg(jsonb_build_object('typ',task_type,'titel',title,'text',description,'prio',priority,'frist',due_at,'status',status)),'[]') FROM public.customer_operation_tasks WHERE company_id=${lit(m.bolag)}))`)
  t.bevis.meddelande = m; t.bevis.fore = lage()
  for (const min of [21, 26, 31]) { t.bevis['svep' + min] = await checkAckDeadlines({ actorUserId: m.anv, companyId: m.bolag, now: om(min) }); t.bevis['efter' + min] = lage() }
  console.log(JSON.stringify(t.bevis, null, 1))
  expect(m.id).toBeTruthy()
}) }, 200000)
