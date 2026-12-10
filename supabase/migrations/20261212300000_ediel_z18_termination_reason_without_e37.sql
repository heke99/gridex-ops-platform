-- Steg 11, V2-Z18-E37: 324 i Gridex egen Z18 är B77-B80 (P 26.A r4 s. 36).
-- E37 (ej giltigt nätavtal) är nätets orsak i Z15 och får inte bli underlag för
-- en egen Z18. Underlagsraderna är oföränderliga, så den nya kontrollen gäller
-- nya rader (NOT VALID); äldre rader med E37 ger ingen Z18 eftersom
-- byggaren läser orsaken ur samma rad och den nya kontrollen ligger i TS-schemat.
BEGIN;
ALTER TABLE public.ediel_service_evidence
  ADD CONSTRAINT ediel_service_evidence_own_z18_reason_v2
  CHECK (permission_termination_reason IS NULL OR permission_termination_reason IN ('B77','B78','B79','B80')) NOT VALID;
COMMIT;
