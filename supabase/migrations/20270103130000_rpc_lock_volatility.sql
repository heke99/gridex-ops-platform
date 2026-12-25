-- PostgREST kör en STABLE-funktion i en skrivskyddad transaktion. De här två når funktioner som låser rader med
-- FOR SHARE, och föll därför med "cannot execute SELECT FOR SHARE in a read-only transaction". Bara märkningen ändras.
-- Kroppar, rättigheter och search_path är orörda. Ingen vy, policy, index eller genererad kolumn använder funktionerna.
ALTER FUNCTION public.ediel_permission_source_is_current_v1(uuid,uuid,uuid) VOLATILE;
ALTER FUNCTION public.gridex_find_scheduled_e66_request_retry_v1(text,uuid[],uuid,uuid) VOLATILE;
