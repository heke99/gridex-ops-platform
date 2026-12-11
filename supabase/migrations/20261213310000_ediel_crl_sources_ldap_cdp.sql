-- EDIEL CA v2/v3 publicerar CDP som LDAP (matris 00_kuvert_och_transport.md §10.5, MOTSAGELSER M-10).
-- Framåtmigrering: 20261208810000 lämnas orörd. CHECK på crl_sources.url tillåter nu antingen
-- https://värd/... (oförändrat) eller strikt ldap://värd:port/<DN>?certificateRevocationList;binary?
-- utan användarinformation, utan procentkodning, frågetecken eller kontrolltecken i DN och med
-- uttrycklig port. Inga funktionskroppar ändras.
ALTER TABLE gridex_certificate_trust.crl_sources DROP CONSTRAINT crl_sources_url_check;
ALTER TABLE gridex_certificate_trust.crl_sources ADD CONSTRAINT crl_sources_url_check CHECK (
  length(url) <= 2048 AND (
    url ~ '^https://[^/@:]+(/[^\s]*)?$'
    OR url ~ '^ldap://[A-Za-z0-9.-]+:[0-9]{1,5}/[^?%@[:cntrl:]]+\?certificateRevocationList;binary\?$'
  )
);
