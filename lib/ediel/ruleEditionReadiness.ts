// Beredskap: databasens gällande regelutgåva ska ha kodens datahash
// (editionDataHash v2: SQL-delmängdens regeldata, det vill säga reglerna som param()
// kan läsa, plus helhetens hash över alla regler inklusive de genererade; se
// scripts/generate-ediel-rule-edition-sql.cjs). En ändrad genererad regel ändrar
// därmed datahashen och kräver en ny, liten utgåva, utan att datan läggs i databasen.
// Kommentarer och formatering i regelfilerna påverkar inte datahashen.
// Utgåvan publiceras med en genererad migrering (scripts/generate-ediel-rule-edition-sql.cjs).
import { editionDataHash, editionHash } from '@/lib/ediel/rules/registry'
import { EDIEL_RULE_EDITION_PUBLISHED } from '@/lib/ediel/ruleEditionPublished.generated'
import { supabaseService } from '@/lib/supabase/service'

export type EdielRuleEditionStatus =
  | 'match'
  /** Kodens utgåva är publicerad i en migrering som databasen inte har kört. */
  | 'database_missing_edition'
  /** Databasen har en nyare utgåva än koden: koden är tillbakarullad. */
  | 'database_newer'
  /** Regeldata är ändrad i koden utan att en ny utgåva är genererad. */
  | 'code_unpublished_change'
  /** Databasens utgåva kunde inte läsas. */
  | 'unavailable'

export type EdielRuleEditionReadiness = {
  status: EdielRuleEditionStatus
  codeDataHash: string
  codeSourceHash: string
  databaseDataHash: string | null
  message: string
}

/** Svaret från public.gridex_ediel_rule_edition_status_v1(p_data_hash). */
export type EdielRuleEditionDatabaseStatus = {
  currentDataHash: string | null
  currentOrdinal: number | null
  codeOrdinal: number | null
}

const HASH = /^[0-9a-f]{64}$/

function hash(value: unknown): string | null {
  return typeof value === 'string' && HASH.test(value) ? value : null
}

function ordinal(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

/** Ren jämförelse. `publishedDataHash` är den senast publicerade utgåvan i repots migreringar. */
export function compareEdielRuleEdition(input: {
  database: EdielRuleEditionDatabaseStatus | null
  codeDataHash?: string
  codeSourceHash?: string
  publishedDataHash?: string
}): EdielRuleEditionReadiness {
  const codeDataHash = input.codeDataHash ?? editionDataHash()
  const codeSourceHash = input.codeSourceHash ?? editionHash()
  const publishedDataHash = input.publishedDataHash ?? EDIEL_RULE_EDITION_PUBLISHED.dataHash
  const databaseDataHash = hash(input.database?.currentDataHash)
  const hashes = `Databasens datahash: ${databaseDataHash ?? 'saknas'}. Kodens datahash: ${codeDataHash} (källhash ${codeSourceHash}).`
  const result = (status: EdielRuleEditionStatus, text: string): EdielRuleEditionReadiness => ({
    status,
    codeDataHash,
    codeSourceHash,
    databaseDataHash,
    message: `${text} ${hashes}`,
  })

  if (codeDataHash !== publishedDataHash) {
    return result(
      'code_unpublished_change',
      'Regeldata är ändrad i koden utan ny utgåva. Kör node scripts/generate-ediel-rule-edition-sql.cjs --migration <ny migrering> och driftsätt migreringen.',
    )
  }
  if (databaseDataHash === codeDataHash) return result('match', 'Databasen har kodens regelutgåva.')
  const currentOrdinal = ordinal(input.database?.currentOrdinal)
  const codeOrdinal = ordinal(input.database?.codeOrdinal)
  if (databaseDataHash && currentOrdinal && codeOrdinal && codeOrdinal < currentOrdinal) {
    return result(
      'database_newer',
      'Databasen har en nyare regelutgåva än koden, så koden är tillbakarullad. Driftsätt den kodversion som hör till databasens utgåva.',
    )
  }
  return result(
    'database_missing_edition',
    `Databasen saknar kodens regelutgåva. Kör väntande migreringar (utgåvan publiceras i ${EDIEL_RULE_EDITION_PUBLISHED.migration}).`,
  )
}

/** Läser databasens status för kodens datahash. Ett läsfel ger `unavailable` (fail closed). */
export async function readEdielRuleEditionReadiness(): Promise<EdielRuleEditionReadiness> {
  const codeDataHash = editionDataHash()
  const { data, error } = await supabaseService.rpc('gridex_ediel_rule_edition_status_v1', { p_data_hash: codeDataHash })
  if (error || data === null || typeof data !== 'object' || Array.isArray(data)) {
    return {
      status: 'unavailable',
      codeDataHash,
      codeSourceHash: editionHash(),
      databaseDataHash: null,
      message: `Databasens regelutgåva kunde inte läsas och kan inte jämföras. Kodens datahash: ${codeDataHash} (källhash ${editionHash()}).`,
    }
  }
  return compareEdielRuleEdition({ database: data as EdielRuleEditionDatabaseStatus })
}
