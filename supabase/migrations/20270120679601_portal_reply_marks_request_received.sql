-- PROD-145: svaret och begärans nya läge sparas i samma transaktion.
-- Samma försök ger fortfarande samma kvitto, eftersom kvittot läses före lägeskontrollen.
CREATE FUNCTION public.gridex_mark_portal_request_answered_v1() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  UPDATE public.customer_info_requests
  SET status = 'received', updated_at = clock_timestamp()
  WHERE id = NEW.linked_info_request_id AND company_id = NEW.company_id AND customer_id = NEW.customer_id
    AND target_party_type = 'customer' AND request_type = 'website_customer_onboarding' AND status = 'draft';
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.gridex_mark_portal_request_answered_v1() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER gridex_mark_portal_request_answered
  AFTER INSERT ON public.customer_portal_completions FOR EACH ROW
  WHEN (NEW.completion_type = 'info_request_reply' AND NEW.linked_info_request_id IS NOT NULL)
  EXECUTE FUNCTION public.gridex_mark_portal_request_answered_v1();

-- Redan besvarade begäran som blivit kvar som utkast.
UPDATE public.customer_info_requests r
SET status = 'received', updated_at = clock_timestamp()
WHERE r.status = 'draft' AND r.target_party_type = 'customer' AND r.request_type = 'website_customer_onboarding'
  AND EXISTS (SELECT FROM public.customer_portal_completions c
    WHERE c.linked_info_request_id = r.id AND c.company_id = r.company_id AND c.customer_id = r.customer_id
      AND c.completion_type = 'info_request_reply' AND c.status NOT IN ('rejected', 'cancelled'));
