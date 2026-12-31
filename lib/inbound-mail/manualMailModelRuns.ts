import { supabaseService } from '@/lib/supabase/service'

const WAIT_MS = [0, 200, 1000]

/** Registrerar svaret från en modellkörning som redan är bokad. Kör aldrig modellen igen.
 * Databasen låser brevet, sparar bara den här körningens resultat och skriver kvittot i samma
 * steg. Sant när resultatet gäller för brevet. Falskt när brevet har ändrats, så att bara
 * kvittot sparades, eller när databasen inte svarade. Då står körningen kvar som startad. */
export async function finishManualMailModelRun(
  inboundId: string, purpose: 'bilaga' | 'tolkning', attemptId: string, result: object, companyId: string | null,
): Promise<boolean> {
  for (const wait of WAIT_MS) {
    if (wait) await new Promise(resolve => setTimeout(resolve, wait))
    try {
      const { data, error } = await supabaseService.rpc('gridex_finish_manual_mail_model_run_v1', {
        p_message_id: inboundId, p_purpose: purpose, p_attempt_id: attemptId, p_result: result, p_company_id: companyId,
      })
      if (!error) return data === 'sparad' || data === 'redan_avslutad'
      if (['22023', 'P0002', 'PGRST202', '42883'].includes(String(error.code))) break
    } catch {
      // Tekniska fel kan innehålla brevtext och loggas inte.
    }
  }
  console.error('[manual-mail] En modellkörning kunde inte slutregistreras.', { attemptId, purpose })
  return false
}
