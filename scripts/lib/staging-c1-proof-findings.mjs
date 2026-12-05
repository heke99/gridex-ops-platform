// C1 staging proof: finding catalogue, target guards and per-finding receipts.
// Pure module (no I/O except the explicit helpers at the bottom); unit-tested in
// __tests__/staging-c1-proof-contract.test.ts.
//
// Owner decision 2026-12-05: a new run against staging on the exact main commit may
// replace the lost staging runs and the main run's 28 originals as evidence. The
// figures of the old main run (2688 intervals, 1809,51 SEK) are therefore replaced
// by this run's own locked prices and manifest; the receipt states its own totals.
import { createHash } from 'node:crypto'
import { stagingProjectTargetError } from './e2e-staging-project.mjs'

export const PROOF_MONTH = '2026-02'
export const PROOF_DAYS = 28
export const INTERVALS_PER_DAY = 96
export const EXPECTED_INTERVALS = PROOF_DAYS * INTERVALS_PER_DAY // 2688

/** Verdicts written into each receipt. Only PASSED counts as proof. */
export const VERDICT = Object.freeze({
  PASSED: 'PASSED',
  FAILED: 'FAILED',
  NOT_RUN: 'NOT_RUN', // a required step did not run (dependency failed or plan mode)
  NOT_PROVABLE: 'NOT_PROVABLE', // the criterion needs something this scenario may not do
})

const NO_COUNTERPARTY = 'Kriteriet kräver faktisk sändning till och mottagning hos en extern Ediel-motpart (DSO). Scenariot får inte skicka externt; repots SMTP/IMAP-simulatorer (GreenMail, lokal CA) finns bara i den ägda lokala native-stacken och får inte riktas mot staging.'

/**
 * Each finding lists the scenario steps whose observed result must be `passed`.
 * `notProvable` is a fixed reason: the finding is never closed by this scenario.
 */
export const FINDINGS = Object.freeze({
  'MAIN03.01': { title: 'Full månad med alla intervall', steps: ['e66_import_all_days', 'underlay_full_month'] },
  'MAIN03.02': { title: 'Alla källors koppling kontrollerad', steps: ['e66_import_all_days', 'source_linkage_all'] },
  'MAIN03.03': { title: 'Tre vanliga källäsningar före sparande', steps: ['source_reads_three_identical'] },
  'MAIN03.04': { title: 'Sparat underlag med förväntat käll- och pristotal', steps: ['underlay_full_month', 'spot_month_locked', 'pricing_locked_totals'] },
  'MAIN03.05': { title: 'Okänt utfall: läs faktisk graf och lås före nytt försök', steps: ['underlay_unknown_outcome_retry'] },
  'MAIN04.01': { title: 'Prepare från exakt underlag', steps: ['prepare_from_underlay'] },
  'MAIN04.02': { title: 'Prepare-repeat utan dubblett', steps: ['prepare_repeat'] },
  'MAIN04.03': { title: 'Faktiskt utkast matchar eget låst facit och källor', steps: ['draft_matches_oracle'] },
  'MAIN04.04': { title: 'Approve efter låst oberoende kvitto', steps: ['approve_after_receipt'] },
  'MAIN04.05': { title: 'Approve-repeat utan ändrad snapshot eller nytt nummer', steps: ['approve_repeat'] },
  'MAIN05.01': { title: 'Fil från godkänd snapshot', steps: ['file_from_snapshot'] },
  'MAIN05.03': {
    title: 'Två skyddade GET ger identiska korrekta XML-bytes',
    steps: ['file_render_twice_identical', 'http_get_authenticated_twice'],
  },
  'MAIN05.04': { title: 'Anonym faktisk fil kräver inloggning', steps: ['http_get_anonymous_refused'] },
  'MAIN05.05': { title: 'Saknat och felaktigt fil-ID ger kontrollerat svar', steps: ['http_get_missing_and_malformed_id'] },
  'EDIEL01.01': { title: '28 CONTRL sänds och tas emot med rätt referenser', steps: [], notProvable: NO_COUNTERPARTY },
  'EDIEL01.02': { title: 'Positiva APERAK köas native utan nya svarskopior', steps: ['ack_queue_observed', 'ack_queue_repeat_unchanged'] },
  'EDIEL01.03': { title: '28 APERAK sänds och tas emot', steps: [], notProvable: NO_COUNTERPARTY },
  'EDIEL01.06': { title: 'Äldre MIME och köposter förblir oförändrade (egen kohort)', steps: ['older_inbound_unchanged'] },
  'CUSTODY01.01': { title: 'Alla fakturakällor återfinns via frysta referenser', steps: ['custody_frozen_refs'] },
  'CUSTODY01.02': { title: 'Fysisk originaldata bevaras', steps: ['custody_original_bytes'] },
  'CUSTODY01.03': { title: 'Otillåten radering av låst källa nekas', steps: ['custody_locked_delete_refused'] },
  'TERM03.02': {
    title: 'Avslut mitt i månaden',
    steps: [],
    notProvable: 'Kriteriet kräver en kvalificerad Z05-källa (nätägarens avslut). Produktens Test Center tar bara emot UTILTS E66; Z05 kan bara födas av en extern nätägare eller av de lokala native-fixturerna (direkt SQL, owned_local_only). Ingen sådan väg är tillåten mot staging.',
  },
  'SITE01.05': {
    title: 'En faktura med båda anläggningar kontra två fakturor i samma fil',
    steps: [],
    notProvable: 'Kriteriet kräver en kund med två kvalificerade anläggningar och samlingsfaktura. Test Center-vägen binder exakt en mätpunkt per testkund; tvåanläggningsfallet finns bara i den lokala native-fixturen (billing-consolidated-invoice-native, direkt SQL) som inte får köras mot staging.',
  },
})

export const FINDING_IDS = Object.freeze(Object.keys(FINDINGS))

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

/** Target guard. Returns null when allowed, else a reason string. Never touches the network. */
export function targetError(env) {
  const target = String(env.GRIDEX_C1_TARGET || '').toLowerCase()
  if (target === 'plan') return null
  if (env.VERCEL_ENV === 'production') return 'production_execution_context'
  if (String(env.GRIDEX_E2E_ALLOW_OUTBOUND || 'NO') !== 'NO') return 'outbound_must_be_NO'
  const url = String(env.GRIDEX_E2E_SUPABASE_URL || '').replace(/\/$/, '')
  if (!url || !env.GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY || !/^[0-9a-f-]{36}$/i.test(String(env.GRIDEX_E2E_ACTOR_USER_ID || ''))) {
    return 'missing_supabase_url_service_key_or_actor'
  }
  if (target === 'local') {
    let host = ''
    try { host = new URL(url).hostname } catch { return 'malformed_url' }
    return host === '127.0.0.1' || host === 'localhost' ? null : 'local_target_must_be_loopback'
  }
  if (target !== 'staging') return 'target_must_be_local_staging_or_plan'
  if (env.GRIDEX_E2E_TARGET !== 'staging' || env.GRIDEX_E2E_CONFIRM_STAGING !== 'YES' || env.GRIDEX_E2E_ALLOW_MUTATION !== 'YES') {
    return 'staging_confirmation_flags_missing'
  }
  const staging = stagingProjectTargetError(url, String(env.GRIDEX_E2E_STAGING_PROJECT_REF || '').trim())
  return staging ? `staging_project_${staging}` : null
}

/** Builds one receipt per finding from the scenario's step log. */
export function buildReceipts({ commit, target, runId, steps, artifacts }) {
  const byName = new Map(steps.map(step => [step.name, step]))
  return FINDING_IDS.map(id => {
    const finding = FINDINGS[id]
    const used = finding.steps.map(name => byName.get(name) ?? { name, status: 'not_run', observed: null })
    let verdict
    if (finding.notProvable) verdict = VERDICT.NOT_PROVABLE
    else if (target === 'plan') verdict = VERDICT.NOT_RUN
    else if (used.some(step => step.status === 'failed')) verdict = VERDICT.FAILED
    else if (used.some(step => step.status === 'not_provable')) verdict = VERDICT.NOT_PROVABLE
    else if (used.every(step => step.status === 'passed')) verdict = VERDICT.PASSED
    else verdict = VERDICT.NOT_RUN
    return {
      finding_id: id,
      title: finding.title,
      verdict,
      commit,
      target,
      run_id: runId,
      reason: finding.notProvable ?? used.find(step => step.status !== 'passed')?.reason ?? null,
      steps: used.map(step => ({ name: step.name, status: step.status, observed: step.observed ?? null, reason: step.reason ?? null, started_at: step.started_at ?? null, duration_ms: step.duration_ms ?? null })),
      artifacts,
    }
  })
}

/** Stable sha256 manifest lines ("<hash>  <path>"), sorted by path. */
export function sha256Manifest(entries) {
  return [...entries].sort((a, b) => a.path.localeCompare(b.path)).map(entry => `${entry.sha256}  ${entry.path}`).join('\n') + '\n'
}
