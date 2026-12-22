-- Ägarbeslut 2026-12-22: bolagets ägare (owner) får minst allt som bolagets administratör
-- (company_admin) får. Koden behandlar redan owner som company_admin
-- (lib/rbac/getUserPermissions.ts, MEMBERSHIP_ROLE_PERMISSION_PROFILE), men databasens
-- behörigheter delades ut roll för roll och owner glömdes i 20261202190000, 20261203020010,
-- 20261203020060, 20261203100000 och 20261208700100. I produktionen saknades fem
-- behörigheter: ediel.energy_sharing.manage, billing.settings.manage,
-- customers.erasure.execute, customers.move_out.register och customers.restriction.execute.
-- Bara tillägg: ingen befintlig rad ändras, och en uttrycklig nekan för owner står kvar.
INSERT INTO public.role_permissions (role_id, role_key, permission_id, permission_key, effect)
SELECT DISTINCT ON (o.id, p.id) o.id, o.key, p.id, p.key, 'allow'
FROM public.roles o
JOIN public.roles a ON a.key = 'company_admin'
JOIN public.role_permissions granted ON granted.role_id = a.id AND coalesce(granted.effect, 'allow') = 'allow'
JOIN public.permissions p ON p.id = granted.permission_id OR p.key = granted.permission_key
WHERE o.key = 'owner'
  AND NOT EXISTS (
    SELECT 1 FROM public.role_permissions existing
    WHERE existing.role_id = o.id AND (existing.permission_id = p.id OR existing.permission_key = p.key)
  );
