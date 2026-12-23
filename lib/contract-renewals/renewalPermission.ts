// F2 (owner decision 2026-12-22): the sentences of the contract the customer signed that decide what
// the system may do after the binding. The database looks for them, word for word, in the frozen
// text of the latest signed request (migration 20261231880000); the contract templates carry them.
// An older or uploaded contract without them never changes product and never keeps the old price by
// itself: staff decide.

/** A fixed-price contract may get the variable monthly price after the binding. */
export const RENEWAL_VARIABLE_PERMISSION_SENTENCE =
  'Elpriset efter bindningstiden är antingen ett nytt fast elpris eller ett rörligt månadspris.'

/** The same for the fixed share of a mixed contract; never read as permission for a fixed-price contract. */
export const RENEWAL_MIX_VARIABLE_PERMISSION_SENTENCE =
  'Elpriset för den fasta andelen efter bindningstiden är antingen ett nytt fast elpris eller ett rörligt månadspris.'

/** The earlier price continues when the customer was not told about a new one in time. */
export const OLD_PRICE_CONTINUES_SENTENCE =
  'Det tidigare priset gäller då tills tiden i ett nytt meddelande har löpt ut.'
