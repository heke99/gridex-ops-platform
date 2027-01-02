-- Ägarbeslut 2026-12-22: bolagets ägare ('owner') får minst allt som bolagsansvarig ('company_admin') får.
-- 20270120680663 gav bolagsansvarig rätten att läsa och ta emot svar men glömde ägaren.
-- Bara tillägg: ingen befintlig rad ändras, och en uttrycklig nekan för ägaren står kvar.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.role_permissions (role_id, role_key, permission_id, permission_key, effect)
SELECT o.id, o.key, p.id, p.key, 'allow'
FROM public.roles AS o
JOIN public.permissions AS p ON p.key IN ('communication.send', 'communication.read') AND p.is_active
WHERE o.key = 'owner' AND o.scope = 'company' AND o.is_active
  AND EXISTS (
    SELECT FROM public.roles AS a
    JOIN public.role_permissions AS granted ON granted.role_id = a.id
    WHERE a.key = 'company_admin' AND coalesce(granted.effect, 'allow') = 'allow'
      AND (granted.permission_id = p.id OR granted.permission_key = p.key)
  )
  AND NOT EXISTS (
    SELECT FROM public.role_permissions AS rp
    WHERE (rp.role_id = o.id OR rp.role_key = o.key)
      AND (rp.permission_id = p.id OR rp.permission_key = p.key)
  );

COMMIT;
