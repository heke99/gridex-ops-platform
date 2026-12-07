// GR2 område G: prov utanför repot. Kör: cd WT && npx vitest run --config <GR2>/G/prov/vitest.prov.config.mts
import fs from 'node:fs'
import { it, expect, vi } from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
import { parseAiBiTechnicalFile } from '@/lib/ediel/aiListFormat'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { resolveEdielGuideAcceptance, resolveAuthoritativeEdielGuide } from '@/lib/ediel/rulebook/guideRegistry'
import { composeProdatAperakText } from '@/lib/ediel/prodat/prodatAperakText'
import { isSmtpDeliveryUncertain } from '@/lib/ediel/transport/smtpOutcome'
import { inboundAckTimerCompletion } from '@/lib/ediel/sla/ackTimerCompletion'

const out: Record<string, unknown> = {}
const OUT = 'granskning2/G/prov/g2.out.json'
const tryRun = (f: () => unknown) => { try { return { ok: true, value: f() } } catch (e) { return { ok: false, error: (e as Error).message } } }

function utilts(withUna: boolean, syntax = 'UNOC:3') {
  const body = ['UNH+1+UTILTS:D:02B:UN:E5SE5A', 'BGM+E66::260+DOC1+9+AB', 'DTM+137:202610301508:203', 'DTM+735:?+0100:406', 'MKS+23+E02::260',
    'NAD+MS+70007:SVK:260', 'NAD+MR+16724:SVK:260', 'IDE+24+SYNTHETIC0001', 'LOC+172+735999260756511878::9', 'LIN+++8716867000030:::9',
    'DTM+324:202607010000202607010015:719', 'QTY+136:500']
  const segs = [`UNB+${syntax}+70007:ZZ+16724:ZZ+261030:1508+SYNTHREF01++23-DDQ-E66-T++1++1`, ...body, `UNT+${body.length + 1}+1`, 'UNZ+1+SYNTHREF01']
  return (withUna ? "UNA:+.? '" : '') + segs.join("'") + "'"
}
const row = (raw: string) => ({ raw_payload: raw, message_standard: 'edifact', direction: 'inbound', status: 'received', syntax_check_status: 'not_checked', validation_report: {}, failure_reason: null }) as never

it('G2-prov', () => {
  // 1. AI/BI huvud med utfyllnad (AI 14.A.3 s. 8 tillåter avslutande semikolon i huvudposten)
  const detail = 'SE1;735999260756511878;9;;;;;Gata 1;12345;Ort;11111;;;;;;;CUST1;Namn;20261001;20261101;'
  const header10 = 'AI;12345;Nät AB;21660;Gridex EL AB;202612070800;;20261001;20261201;Ver20140401'
  const padded = header10 + ';'.repeat(12)
  out.ai_header_10 = tryRun(() => parseAiBiTechnicalFile(header10 + '\r\n' + detail + '\r\n').rows.length)
  out.ai_header_padded = tryRun(() => parseAiBiTechnicalFile(padded + '\r\n' + detail + '\r\n').rows.length)
  out.ai_header_padded_lf_bom = tryRun(() => parseAiBiTechnicalFile('﻿' + header10 + '\n' + detail + '\n').rows.length)
  // 2. UNOC:3 utan UNA, och UNOB:2
  out.syntax_with_una = (({ok,issues})=>({ok,issues:issues.map((i:{code:string})=>i.code)}))(validateEdifactSyntax(row(utilts(true))) as never)
  out.syntax_without_una = (({ok,issues})=>({ok,issues:issues.map((i:{code:string})=>i.code)}))(validateEdifactSyntax(row(utilts(false))) as never)
  out.syntax_unob2 = (({ok,issues})=>({ok,issues:issues.map((i:{code:string})=>i.code)}))(validateEdifactSyntax(row(utilts(true, 'UNOB:2'))) as never)
  const env=(raw:string)=>{const r=validateEdifactEnvelope(raw);return {ok:r.ok,issues:r.issues.map(i=>i.code)}}
  out.env_with_una=env(utilts(true));out.env_without_una=env(utilts(false));out.env_unob2=env(utilts(true,'UNOB:2'));out.env_unoa3=env(utilts(true,'UNOA:3'))
  // 3. Versionsval per datum
  for (const d of ['2026-09-30', '2026-10-01', '2026-10-14', '2026-10-15', '2026-12-07', '2027-03-31', '2027-04-01', '2027-04-14', '2027-04-15']) {
    const p = selectRulebookVersion({ family: 'PRODAT', referenceDate: d })
    const ap = selectRulebookVersion({ family: 'APERAK', referenceDate: d, sourceMessageFamily: 'PRODAT' })
    const au = selectRulebookVersion({ family: 'APERAK', referenceDate: d, sourceMessageFamily: 'UTILTS' })
    const u = resolveEdielGuideAcceptance({ family: 'UTILTS', referenceDate: d, associationAssignedCode: 'E5SE5A' })
    const c = selectRulebookVersion({ family: 'CONTRL', referenceDate: d })
    out['v' + d] = { prodat: p.messageTypeToken, prodatTo: p.effectiveTo, aperakP: ap.messageTypeToken, aperakU: au.messageTypeToken,
      utiltsIn: u.acceptedInbound.map(g => g.guideRevision), utiltsOut: u.acceptedOutbound.map(g => g.guideRevision), grace: u.previousGuideGraceActive, contrl: c.messageTypeToken }
  }
  out.e2se7a = tryRun(() => resolveAuthoritativeEdielGuide({ family: 'PRODAT', referenceDate: '2027-04-02', associationAssignedCode: 'E2SE7A' }).guideRevision)
  out.e2se5a = tryRun(() => resolveAuthoritativeEdielGuide({ family: 'PRODAT', referenceDate: '2026-12-07', associationAssignedCode: 'E2SE5A' }).guideRevision)
  out.utilts_u3_after = tryRun(() => resolveEdielGuideAcceptance({ family: 'UTILTS', referenceDate: '2026-12-07' }).acceptedInbound.map(g => g.guideRevision))
  // 4. A905 över 70 tecken (E6: kapa citatet, utelämna bara citatet)
  const long = 'X'.repeat(80)
  const diag = { kind: 'field', fieldNumber: '228', errorKind: 'invalid', failureEvidence: [{ content: long, raw: 'NAD+UD', locator: 'NAD/3036' }] } as never
  out.a905_long = composeProdatAperakText(diag)
  // 5. SMTP-utfall (ACK-T-02/03)
  out.smtp_conn_timeout = isSmtpDeliveryUncertain({ code: 'ETIMEDOUT', command: 'CONN' })
  out.smtp_connect_syscall = isSmtpDeliveryUncertain({ code: 'ESOCKET', command: 'CONN', syscall: 'connect' })
  // 6. Negativ CONTRL avslutar APERAK-väntan (ACK-S-08)
  const src = { id: 's', company_id: 'c', environment: 'test', message_family: 'PRODAT', raw_payload: '', direction: 'inbound' } as never
  out.timer_negative_contrl = inboundAckTimerCompletion({ source: src, timerType: 'aperak_due', acknowledgements: [{ id: 'a', company_id: 'c', environment: 'test', related_message_id: 's', direction: 'outbound', status: 'sent', message_sent_at: '2026-12-07T08:00:00Z', message_family: 'CONTRL', ack_outcome: 'negative' }] })
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1))
  expect(1).toBe(1)
})
