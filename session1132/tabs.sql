-- Insert after member3's revocation/restore assertions, BEFORE rollback to member.
-- Keep A's actual revoked binding and one pending draft. B owns neither.
DO $capture$
DECLARE
 ca CONSTANT uuid:='10610000-0000-4000-8000-000000000001';
 k uuid; u uuid; b uuid; fresh uuid:=gen_random_uuid();
BEGIN
 SELECT id,customer_id INTO STRICT k,u FROM public.customer_contracts
 WHERE company_id=ca AND status='pending_signature' AND signed_at IS NULL;
 SELECT id INTO STRICT b FROM gridex_first_z03.owner_bindings
 WHERE company_id=ca AND owner_user_id=auth.uid() AND revoked_at IS NOT NULL;
 IF EXISTS(SELECT FROM gridex_first_z03.owner_bindings WHERE company_id<>ca)
  OR EXISTS(SELECT FROM public.customer_contracts WHERE company_id<>ca)
  OR NOT EXISTS(SELECT FROM public.customers WHERE id=u AND company_id=ca)
 THEN RAISE EXCEPTION 'expected one company with draft and revoked binding'; END IF;
 PERFORM set_config('session1132.contract',k::text,true);
 PERFORM set_config('session1132.customer',u::text,true);
 PERFORM set_config('session1132.binding',b::text,true);
 PERFORM set_config('session1132.new_login',fresh::text,true);
 PERFORM set_config('session1132.first_claims',current_setting('request.jwt.claims'),true);
 INSERT INTO auth.sessions(id,user_id,not_after) VALUES(fresh,auth.uid(),now()+interval '1 hour');
END$capture$;
SET LOCAL ROLE authenticated;
DO $tabs$
DECLARE
 ca CONSTANT uuid:='10610000-0000-4000-8000-000000000001';
 cb CONSTANT uuid:='11320000-0000-4000-8000-000000000002';
 actor uuid:=current_setting('context1102.subject')::uuid;
 k uuid:=current_setting('session1132.contract')::uuid;
 u uuid:=current_setting('session1132.customer')::uuid;
 b uuid:=current_setting('session1132.binding')::uuid;
 old_login text:=auth.jwt()->>'session_id';
 ctx jsonb; status_row jsonb; x uuid; scope_match boolean; step integer:=0;
BEGIN
 -- Simulated *server* selections. SQL never sees the real browser cookie.
 -- Same login, A -> B -> missing -> A, then a different valid login for A.
 FOREACH x IN ARRAY ARRAY[ca,cb,NULL::uuid,ca,ca] LOOP
  step:=step+1;
  IF step=5 THEN
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated',
     'session_id',current_setting('session1132.new_login'))::text,true);
  END IF;
  IF current_user<>'authenticated' OR auth.uid() IS DISTINCT FROM actor
   OR auth.role() IS DISTINCT FROM 'authenticated' OR public.gridex_is_current_session_allowed() IS NOT TRUE
   OR old_login IS NULL OR (auth.jwt()->>'session_id' = old_login) IS DISTINCT FROM (step<5)
  THEN RAISE EXCEPTION 'expected same actor with validated mock login, step %',step; END IF;
  IF x IS NULL THEN
   -- Fail closed instead of resolving a default tenant.
   ctx:=NULL; status_row:=NULL;
  ELSE
   ctx:=public.canonical_authenticated_tenant_context(x);
   status_row:=public.gridex_first_z03_status_v1(x);
   IF (ctx @> jsonb_build_object('authorized',true,'is_platform_admin',true,
       'user_id',actor,'selected_company_id',x,'access_invariant_ok',true)) IS NOT TRUE
    OR (ctx->'active_permission_keys' @> '["switching.read","switching.write"]'::jsonb) IS NOT TRUE
    OR public.gridex_actor_has_company_permission(actor,x,'switching.read') IS NOT TRUE
    OR public.gridex_actor_has_company_permission(actor,x,'switching.write') IS NOT TRUE
    OR status_row IS DISTINCT FROM jsonb_build_object('companyId',x,'allowed',false,
       'pending',false,'choice',NULL,'bindingId',NULL)
   THEN RAISE EXCEPTION 'unexpected context, permissions or status, step %',step; END IF;
   BEGIN
    PERFORM public.gridex_confirm_first_z03_v1(x,b,u,k,true);
    RAISE EXCEPTION 'revoked or cross-tenant submission accepted, step %',step;
   EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM<>'first_z03_access_denied' THEN RAISE; END IF;
   END;
  END IF;
  -- Necessary conditions ONLY. Not sufficient for any decision.
  scope_match:=(x=ca AND ctx->>'selected_company_id'=ca::text
    AND status_row->>'companyId'=ca::text AND auth.uid()=actor) IS TRUE;
  IF scope_match IS DISTINCT FROM (step IN (1,4,5))
   OR (scope_match AND auth.jwt()->>'session_id'=old_login) IS DISTINCT FROM (step IN (1,4))
  THEN RAISE EXCEPTION 'unexpected model comparison, step %',step; END IF;
  IF step=2 AND (public.canonical_authenticated_tenant_context(ca)->>'selected_company_id')
     IS DISTINCT FROM ca::text THEN RAISE EXCEPTION 'could not distinguish caller input from server selection'; END IF;
 END LOOP;
 PERFORM set_config('request.jwt.claims',current_setting('session1132.first_claims'),true);
 RAISE NOTICE '1132 PASS two companies, stale or absent selection differs, same actor after new login, 4 RPC denials';
END$tabs$;
RESET ROLE;
DO $effects$
BEGIN
 IF EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_z03.receipts)
  OR EXISTS(SELECT FROM gridex_first_z03.automation_choices)
  OR EXISTS(SELECT FROM gridex_first_mail.decisions)
  OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.tenant_email_outbox)
  OR NOT EXISTS(SELECT FROM public.customer_contracts WHERE id=current_setting('session1132.contract')::uuid
   AND company_id='10610000-0000-4000-8000-000000000001' AND customer_id=current_setting('session1132.customer')::uuid
   AND status='pending_signature' AND signed_at IS NULL)
  OR NOT EXISTS(SELECT FROM gridex_first_z03.owner_bindings WHERE id=current_setting('session1132.binding')::uuid
    AND revoked_at IS NOT NULL)
 THEN RAISE EXCEPTION 'unexpected effect before rollback'; END IF;
END$effects$;
