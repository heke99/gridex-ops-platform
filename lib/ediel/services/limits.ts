/** Internal API payload bound, shared by assignment producers and scoped reads.
 * This is not a wire purpose-code rule or permission to change declared text. */
export const EDIEL_SERVICE_PURPOSE_MAX_LENGTH = 2000

/** NY.44: orsaker i eget Z18V. B80 när avtalet har upphört, B79 när kunden har återkallat. */
export const OWN_TERMINATION_REASONS = ['B79', 'B80'] as const
