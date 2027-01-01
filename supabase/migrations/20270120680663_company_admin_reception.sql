-- 20260519 tilldelade bara rättigheter som redan fanns då.
-- 20260924003708 fyllde i katalogen, men lade inte till rollkopplingen.
-- 20261001084343 kräver communication.send för att registrera ett inkommet svar.
-- Vid läsning av samma svar kräver mottagningen communication.read.
-- Komplettera enbart bolagsansvarigs befintliga rollbeskrivning.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.role_permissions (role_id, role_key, permission_id, permission_key, effect)
SELECT r.id, r.key, p.id, p.key, 'allow'
FROM public.roles AS r
JOIN public.permissions AS p ON p.key IN ('communication.send', 'communication.read') AND p.is_active
WHERE r.key = 'company_admin' AND r.scope = 'company' AND r.is_active
  AND p.key = ANY(public.gridex_staff_role_profile_v1(r.key))
  AND NOT EXISTS (
    SELECT FROM public.role_permissions AS rp
    WHERE (rp.role_id = r.id OR rp.role_key = r.key)
      AND (rp.permission_id = p.id OR rp.permission_key = p.key)
  );

COMMIT;
