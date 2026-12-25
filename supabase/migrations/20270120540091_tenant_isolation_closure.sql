-- Collections 10 and 11: every new table is classified, the reachable tenant table gets its company guard, and the
-- two service views read as the invoker. No row, grant to a client role or business rule changes.
SET lock_timeout='5s';

INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by) VALUES
 ('ediel_supplier_drafts','tenant','Draft of the company setup guide, one per company, environment and person',NULL,'migration:20270120540091'),
 ('ediel_contact_profiles','tenant','Contact person per recipient type of one company',NULL,'migration:20270120540091'),
 ('last_resort_roles','tenant','Default supply role of one company per environment and grid owner',NULL,'migration:20270120540091'),
 ('ediel_agent_handover_tasks','tenant','Handover task for one agent relation of one company',NULL,'migration:20270120540091'),
 ('ediel_agent_publication_tasks','tenant','Publication deadline of one company',NULL,'migration:20270120540091'),
 ('ediel_supplier_areas','tenant','Grid areas where one company expects to supply',NULL,'migration:20270120540091'),
 ('ediel_platform_agent_settings','platform_shared','The platform''s own agent per environment; holds no company data',NULL,'migration:20270120540091'),
 ('ediel_network_contacts','platform_shared','The platform''s own contact towards grid companies per environment; holds no company data',NULL,'migration:20270120540091'),
 ('ediel_agent_evidence','platform_shared','Agreement and approval evidence of a market actor acting as agent; holds no company data',NULL,'migration:20270120540091')
 ON CONFLICT (table_name) DO NOTHING;

CREATE POLICY producer_handlers_company_guard ON public.ediel_producer_handlers AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_write_company(company_id));

-- Signed-in sessions hold no privilege on this table, so its policy had no effect. The other two tables keep theirs.
DROP POLICY permission_lock_read ON public.meter_reading_values;

-- The service role reads both views and already holds SELECT on every table but this one. Three identifiers suffice.
GRANT SELECT(company_id,series_id,permission_site_id) ON gridex_ediel_ack_replay.metering_permission_series_scopes TO service_role;
ALTER VIEW public.normalized_metering_values_readable_v1 SET (security_invoker=true);
ALTER VIEW public.meter_reading_values_readable_v1 SET (security_invoker=true);
