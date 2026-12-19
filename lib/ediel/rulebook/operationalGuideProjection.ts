export type UtiltsApplicationReferenceMessageCode =
  | 'S01' | 'S02' | 'S03' | 'S04' | 'S05' | 'S07'
  | 'E30' | 'E31' | 'E66'

export type UtiltsRequestMessageCode = 'E72' | 'E73' | 'E74' | 'S06'

/**
 * Exact static Application Reference values from Svenska kraftnät UTILTS 25-A-3
 * field 311. Process-type variants for S01/S05 are intentionally NOT expanded
 * here: the guide delegates their valid suffixes to the time-series-product
 * code list. Until that code list is represented by a trusted canonical
 * registry, those dynamic variants must fail closed instead of accepting an
 * arbitrary `23-...-<processType>` string.
 */
export const UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES: Readonly<
  Record<UtiltsApplicationReferenceMessageCode, readonly string[]>
> = {
  S02: ['23-DDQ-S02-S'],
  S03: ['23-DDQ-S03-S', '23-DDK-S03-S', '23-DDX-S03-S'],
  S04: ['23-DDK-S04-S'],
  E30: ['23-MDR-E30-S', '23-MDR-E30-T'],
  E31: [
    '23-DDQ-E31-S', '23-DDQ-E31-T',
    '23-DDK-E31-S', '23-DDK-E31-T',
    '23-DEA-E31-T',
    '23-DDX-E31-S', '23-DDX-E31-T',
  ],
  E66: [
    '23-DEA-E66-S', '23-DEA-E66-T',
    '23-DDQ-E66-S', '23-DDQ-E66-T',
    '23-DEC-E66-S', '23-DEC-E66-T',
    '23-DGI-E66-S', '23-DGI-E66-T',
    '23-DDK-E66-S', '23-DDK-E66-T',
    '23-PQ-E66-T',
    '23-EZ-E66-T',
  ],
  S01: ['23-DDK-S01-S', '23-DEA-S01-T'],
  S05: ['23-DDQ-S05-S'],
  S07: [
    '23-DDQ-S07-S', '23-DDQ-S07-T',
    '23-DEC-S07-S', '23-DEC-S07-T',
    '23-DDK-S07-S', '23-DDK-S07-T',
  ],
} as const

export function listedUtiltsReference(reference: string): boolean {
  return Object.values(UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES).some(values => values.includes(reference))
}
