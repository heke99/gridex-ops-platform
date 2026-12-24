export const monthIncompleteMessage = 'Månadskörningen pågår eller är inte slutförd. Vänta tills den är klar eller starta om den innan du förbereder fakturor.'
export class MonthIncompleteError extends Error {
  constructor() { super(monthIncompleteMessage) }
}
