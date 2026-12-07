// Beredskap: databasens regelutgåva ska vara lika med registrets utgåva.
// Databasen publicerar utgåvan med en genererad migrering
// (scripts/generate-ediel-rule-edition-sql.cjs); koden har EDIEL_RULE_EDITION_HASH.
import { editionHash } from '@/lib/ediel/rules/registry'
import { supabaseService } from '@/lib/supabase/service'

export type EdielRuleEditionReadiness = {
  status: 'match' | 'mismatch' | 'missing' | 'unavailable'
  codeHash: string
  databaseHash: string | null
  message: string
}

const HASH = /^[0-9a-f]{64}$/

/** Jämför databasens hash med registrets. Ren funktion. */
export function compareEdielRuleEdition(databaseHash: unknown, codeHash: string = editionHash()): EdielRuleEditionReadiness {
  if (typeof databaseHash !== 'string' || !HASH.test(databaseHash)) {
    return {
      status: 'missing',
      codeHash,
      databaseHash: null,
      message: `Ingen regelutgåva är publicerad i databasen. Koden kräver utgåvan ${codeHash}.`,
    }
  }
  if (databaseHash !== codeHash) {
    return {
      status: 'mismatch',
      codeHash,
      databaseHash,
      message: `Databasens regelutgåva ${databaseHash} är inte kodens utgåva ${codeHash}. Publicera utgåvan med en ny migrering.`,
    }
  }
  return { status: 'match', codeHash, databaseHash, message: `Databasen och koden har regelutgåvan ${codeHash}.` }
}

/** Läser databasens gällande utgåva. Ett läsfel ger `unavailable` (fail closed). */
export async function readEdielRuleEditionReadiness(): Promise<EdielRuleEditionReadiness> {
  const { data, error } = await supabaseService.rpc('gridex_ediel_rule_edition_hash_v1')
  if (error) {
    const codeHash = editionHash()
    return {
      status: 'unavailable',
      codeHash,
      databaseHash: null,
      message: `Databasens regelutgåva kunde inte läsas, så den kan inte jämföras med kodens utgåva ${codeHash}.`,
    }
  }
  return compareEdielRuleEdition(data)
}
