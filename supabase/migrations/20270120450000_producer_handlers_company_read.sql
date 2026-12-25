-- Del 2.30: Handläggare för producentuppdrag läses bara av den som får läsa bolaget.
-- Behörigheten metering.write i samma bolag krävs som förut. Nu krävs också samma bolagsspärr som i övriga
-- bolagstabeller, som prövar sessionen och ett aktivt medlemskap.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER POLICY producer_handlers_read ON public.ediel_producer_handlers
  USING (public.gridex_can_read_company(company_id)
    AND public.gridex_actor_has_company_permission((SELECT auth.uid()),company_id,'metering.write')
    AND EXISTS (SELECT FROM public.ediel_producer_mandates m
      WHERE m.company_id=ediel_producer_handlers.company_id AND m.id=ediel_producer_handlers.mandate_id));
