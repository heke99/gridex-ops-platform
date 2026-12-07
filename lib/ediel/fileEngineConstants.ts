// Pure TGT defaults; registry lookups must not import database/file-engine execution.
// No sending actor is a constant here: a company's TGT/AGT sender is read from
// its canonical Ediel identity (lib/ediel/tenant/tenantEdielIdentity.ts).
export const EDIEL_TGT_TESTSYSTEM_EDIEL_ID = "91100";
export const EDIEL_TGT_TESTSYSTEM_EMAIL = "91100@ediel.se";
export const EDIEL_TGT_PRODAT_SENDER_SUB_ADDRESS = "PRODAT";
// In the PRODAT 26.A EDIFACT interchange, Edielportalens testsystem uses
// receiver subaddress PRODAT. This is separate from SMTP address 91100@ediel.se.
export const EDIEL_TGT_PRODAT_RECEIVER_SUB_ADDRESS = "PRODAT";
export const EDIEL_TGT_PRODAT_APPLICATION_REFERENCE = "23-DDQ-PRODAT";
export const EDIEL_TGT_PRODAT_ESCO_APPLICATION_REFERENCE = "23-DGI-PRODAT";
