// Koderna i Gridex egen E73 är desamma som i det förväntade datasvaret
// (F-E73-BYGG, steg 11). Källa i regelmatris v55:
// - 223: V33-BESLUT-06, R-E30-223-008, UTILTS-K-REASONS: requesten speglar sitt
//   svar. E66 till elleverantör E88, till DGI E23. E73 som begär S02 använder
//   Z01 med SVK (UTILTS-K-FLOW-E73S02, V43-REQ-F07).
// - 502: U-F-062-1-14/E73, VU-01: skedet följer den begärda typen. E66 E02,
//   S02/S03/S04 E04.
// - 509: U-F-062-1-17/E73: i en request är 509 avsändarens roll för den begärda
//   produkten, en tredje NAD med bara rollkod.
// - 513: BYGG-U-03: CCI+++E12::260 följt av CAV+<riktning>::260; E17 uttag,
//   E18 inmatning.

export type E73RequestedType = 'E66' | 'S02'
export type E73SenderRole = 'DDQ' | 'DGI'

export type E73RequestCodes = {
  /** STS+7 C556 (9013 med 1131/3055). */
  readonly reasonComposite: string
  /** MKS C332/3496. */
  readonly phase: string
  /** SG2 NAD 3035 (fält 509). */
  readonly subordinateRole: string
}

export function e73RequestCodes(requested: string, senderRole: string): E73RequestCodes {
  if (senderRole !== 'DDQ' && senderRole !== 'DGI') throw new Error('utilts_e73_sender_role_unsupported')
  if (requested === 'S02') {
    if (senderRole !== 'DDQ') throw new Error('utilts_e73_s02_requires_ddq')
    return { reasonComposite: 'Z01:SVK:260', phase: 'E04', subordinateRole: 'DDQ' }
  }
  if (requested === 'E66') {
    return { reasonComposite: senderRole === 'DGI' ? 'E23::260' : 'E88::260', phase: 'E02', subordinateRole: senderRole }
  }
  throw new Error('utilts_e73_requested_type_unsupported')
}

/** Fält 513 (typ av anläggning) ur anläggningens typ: E17 uttag, E18 inmatning. */
export function e73InstallationDirection(siteType: string | null | undefined): 'E17' | 'E18' {
  const value = (siteType ?? '').trim().toLowerCase()
  return value === 'production' || value === 'produktion' ? 'E18' : 'E17'
}

/** Fält 260a: nätområdets id, alltid tre tecken (U 25.A-5 s. 78; Bil. 1 s. 123). */
export function e73GridAreaCode(value: string | null | undefined): string {
  const code = (value ?? '').trim().toUpperCase()
  if (!/^[A-Z0-9]{3}$/.test(code)) throw new Error('utilts_e73_grid_area_code_required')
  return code
}

/** Fält 505 (IDE) skiljer sig från fält 203 (BGM) (UTILTS-F203-02). */
export function e73TransactionReference(documentReference: string): string {
  if (!documentReference) throw new Error('utilts_e73_document_reference_required')
  if (documentReference.length < 35) return `T${documentReference}`
  return `${documentReference.startsWith('T') ? 'U' : 'T'}${documentReference.slice(1)}`
}
