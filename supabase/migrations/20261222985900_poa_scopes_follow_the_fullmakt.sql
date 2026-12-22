-- Fullmaktens omfattning (power_of_attorney_scopes) skrivs av en utlösare på powers_of_attorney. Den kördes med den inloggades
-- rättigheter, men tabellen har ingen läspolicy för authenticated. Därför nekades personalens granskning av en webbfullmakt
-- (on conflict do update kräver läsrätt), och en återkallad fullmakt lämnade sina omfattningsrader aktiva utan felmeddelande.
-- Utlösaren körs nu med ägarens rättigheter. Raderna följer bara den fullmakt som den inloggade redan har fått ändra;
-- ingen får ny läsrätt, och funktionens innehåll och search_path är oförändrade.
alter function public.gridex_materialize_poa_scopes() security definer;
revoke all on function public.gridex_materialize_poa_scopes() from public, anon, authenticated;
