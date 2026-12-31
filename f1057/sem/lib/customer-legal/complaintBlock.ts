// C01/C05 (R44.3 rad 97 och 101): källa och ordalydelse, lästa 2026-12-22 från
// data.riksdagen.se. Spärren gäller varje elanvändare (företag inräknade) och både
// leverantörens uppsägning och begäran om avbrott (Z08H). Konsumentreglerna (11 kap. 1997,
// 16 kap. 2026: betalningsuppmaning, socialnämnd, K08, C02/C06) gäller bara konsumenter.
// Databasens spärr för uppsägning: gridex_complaint_block_gaps_v1 (20261223800000; uppsägningen i 20261223800100).
// Z08H-spärren: z08hLegalGaps i disconnectionReview.ts.

export const COMPLAINT_BLOCK_SOURCES = {
  C01: {
    source: 'Ellag (1997:857) 9 kap. 23 c §',
    validThrough: '2026-12-31',
    wording: 'En elleverantör får inte säga upp ett leveransavtal eller begära att överföringen av el till en elanvändare ska avbrytas, '
      + 'om den omständighet som leverantören vill lägga till grund för åtgärden är föremål för 1. ett sådant klagomål som avses i 19 § '
      + 'och klagomålet inte har besvarats av elleverantören, eller 2. tvistlösning utanför domstol.',
    exception: 'otillbörligt syfte',
    complaintProvision: 'Ellag (1997:857) 9 kap. 19 §',
  },
  C05: {
    source: 'Elmarknadslag (2026:1281) 12 kap. 25 §',
    validFrom: '2027-01-01',
    wording: 'Samma förbud med "transporten av el" i stället för "överföringen av el" och klagomål enligt 18 §.',
    exception: 'otillbörligt syfte',
    complaintProvision: 'Elmarknadslag (2026:1281) 12 kap. 18 §',
  },
} as const

/** Regeln följer åtgärdens svenska kalenderdag (YYYY-MM-DD). */
export function complaintBlockRule(actionOn: string): 'C01' | 'C05' {
  return actionOn < '2027-01-01' ? 'C01' : 'C05'
}
