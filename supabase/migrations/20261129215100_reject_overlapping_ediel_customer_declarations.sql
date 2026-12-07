BEGIN;

CREATE TABLE gridex_customer_masterdata.declaration_write_scopes (
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  environment text NOT NULL,
  PRIMARY KEY (company_id,customer_id,environment)
);

ALTER TABLE gridex_customer_masterdata.declaration_write_scopes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_customer_masterdata.declaration_write_scopes
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_customer_masterdata.reject_overlapping_declaration_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO pg_catalog
AS $guard$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'customer-masterdata:' || NEW.company_id::text || ':' || NEW.customer_id::text,
    0
  ));

  -- A tuple write serializes snapshots that predate a competing declaration.
  INSERT INTO gridex_customer_masterdata.declaration_write_scopes(company_id,customer_id,environment)
    VALUES (NEW.company_id,NEW.customer_id,NEW.environment)
  ON CONFLICT (company_id,customer_id,environment) DO UPDATE
    SET environment = EXCLUDED.environment;

  IF EXISTS (
    SELECT 1
    FROM gridex_customer_masterdata.signed_declarations existing
    WHERE (existing.company_id, existing.customer_id, existing.environment) =
      (NEW.company_id, NEW.customer_id, NEW.environment)
      AND tstzrange(existing.valid_from, existing.valid_to, '[)') &&
          tstzrange(NEW.valid_from, NEW.valid_to, '[)')
      AND NOT EXISTS (
        SELECT 1
        FROM gridex_customer_masterdata.revocations revocation
        WHERE revocation.declaration_id = existing.id
      )
  ) THEN
    RAISE EXCEPTION 'customer_masterdata_declaration_validity_overlaps'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$guard$;

REVOKE ALL ON FUNCTION gridex_customer_masterdata.reject_overlapping_declaration_v1()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER customer_masterdata_overlap_guard
BEFORE INSERT ON gridex_customer_masterdata.signed_declarations
FOR EACH ROW
EXECUTE FUNCTION gridex_customer_masterdata.reject_overlapping_declaration_v1();

COMMIT;
