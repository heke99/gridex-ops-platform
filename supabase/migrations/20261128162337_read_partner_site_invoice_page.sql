DO $migration$
BEGIN
  CREATE FUNCTION public.gridex_read_partner_site_invoice_page_v1(
    p_company_id uuid,
    p_customer_id uuid,
    p_site_id uuid,
    p_from_issued_at timestamptz,
    p_until_issued_at timestamptz,
    p_after_issued_at timestamptz,
    p_after_id uuid
  ) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY INVOKER
  SET search_path = pg_catalog
  SET timezone = 'UTC'
  AS $function$
    SELECT COALESCE(
      jsonb_agg(to_jsonb(page) ORDER BY page.issued_at DESC NULLS LAST, page.id DESC),
      '[]'::jsonb
    )
    FROM (
      SELECT i.id, i.invoice_reference, i.invoice_number, i.amount_inc_vat,
             i.currency, i.due_date, i.issued_at, i.status
      FROM public.customer_invoices AS i
      WHERE i.company_id = p_company_id
        AND i.customer_id = p_customer_id
        AND i.status IN ('issued', 'sent', 'paid', 'overdue', 'cancelled', 'credited')
        AND (p_from_issued_at IS NULL OR i.issued_at >= p_from_issued_at)
        AND (p_until_issued_at IS NULL OR i.issued_at < p_until_issued_at)
        AND (
          (p_after_id IS NULL AND p_after_issued_at IS NULL)
          OR (p_after_issued_at IS NULL AND i.issued_at IS NULL AND i.id < p_after_id)
          OR (p_after_issued_at IS NOT NULL AND p_after_id IS NOT NULL
              AND (i.issued_at IS NULL OR (i.issued_at, i.id) < (p_after_issued_at, p_after_id)))
        )
        AND EXISTS (
          SELECT 1
          FROM public.customer_contracts AS c
          WHERE c.company_id = p_company_id
            AND c.customer_id = p_customer_id
            AND c.customer_site_id = p_site_id
            AND c.id = COALESCE(i.customer_contract_id, i.contract_id)
        )
      ORDER BY i.issued_at DESC NULLS LAST, i.id DESC
      LIMIT 101
    ) AS page;
  $function$;

  REVOKE ALL ON FUNCTION public.gridex_read_partner_site_invoice_page_v1(uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, uuid)
    FROM PUBLIC, anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION public.gridex_read_partner_site_invoice_page_v1(uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, uuid)
    TO service_role;
END
$migration$;
