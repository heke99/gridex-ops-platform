-- GRIDEX-AUD-006: a directory lookup miss has no certificate, so it cannot
-- carry sha256_fingerprint. Allow NULL only for lookup_status='not_found',
-- forbid certificate material on miss rows and keep one miss row per
-- tenant/actor/address. Found rows keep the existing NOT NULL semantics.
SET lock_timeout = '5s';
SET statement_timeout = '30s';

ALTER TABLE public.ediel_certificate_directory_cache
  ALTER COLUMN sha256_fingerprint DROP NOT NULL;

ALTER TABLE public.ediel_certificate_directory_cache
  ADD CONSTRAINT ediel_certificate_directory_cache_fingerprint_chk
    CHECK (
      (lookup_status <> 'not_found' AND sha256_fingerprint IS NOT NULL)
      OR (lookup_status = 'not_found' AND sha256_fingerprint IS NULL AND fingerprint_sha256 IS NULL
          AND certificate_id IS NULL AND public_certificate_pem IS NULL AND certificate_pem IS NULL
          AND raw_der_base64 IS NULL AND certificate_der IS NULL)
    );

CREATE UNIQUE INDEX ediel_certificate_directory_cache_miss_scope_idx
  ON public.ediel_certificate_directory_cache (company_id, platform_market_actor_id, smtp_email)
  NULLS NOT DISTINCT
  WHERE lookup_status = 'not_found';

RESET statement_timeout;
RESET lock_timeout;
