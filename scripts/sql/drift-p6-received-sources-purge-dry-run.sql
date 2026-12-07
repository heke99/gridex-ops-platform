-- Drift P6 dry run (READ ONLY, aggregate counts only, no personal data).
-- Run in a read-only session, e.g.
--   PGOPTIONS='-c default_transaction_read_only=on' psql -f <this file>
-- Reports per company and retention (archive) class how many stored files
-- would become purge-eligible once received_sources_no_update_delete is gone.
-- Eligibility mirrors ediel_begin_blob_purge_v1's static preconditions:
-- latest review approved, no decision revocation, no tombstone yet, the
-- signed policy's retainUntil passed and the original bytes still present.
-- Live authority (current reviewer grants, issuer key validity, HMAC) is
-- re-checked by the RPC itself at purge time, so this is an upper bound.
WITH latest_review AS (
  SELECT DISTINCT ON (r.decision_id) r.decision_id, r.outcome
  FROM gridex_ediel_retention.blob_reviews r
  ORDER BY r.decision_id, r.created_at DESC, r.id DESC
), decisions AS (
  SELECT d.company_id, d.retention_class, d.target_id,
         lr.outcome = 'approved' AS approved,
         EXISTS (SELECT FROM gridex_ediel_retention.blob_revocations v WHERE v.decision_id = d.id) AS revoked,
         EXISTS (SELECT FROM gridex_ediel_retention.blob_tombstones t WHERE t.retention_class = d.retention_class AND t.target_id = d.target_id) AS tombstoned,
         CASE WHEN coalesce(d.issuer_receipt->>'payloadBase64', '') ~ '^[A-Za-z0-9+/=]{1,32768}$'
              THEN (convert_from(decode(d.issuer_receipt->>'payloadBase64', 'base64'), 'UTF8')::jsonb->>'retainUntil')
         END AS retain_until
  FROM gridex_ediel_retention.blob_decisions d
  LEFT JOIN latest_review lr ON lr.decision_id = d.id
), classified AS (
  SELECT x.*,
         CASE x.retention_class
           WHEN 'received_ediel_message_content' THEN EXISTS (
             SELECT FROM gridex_received_sources.sources s
             WHERE s.source_message_id = x.target_id AND s.company_id = x.company_id AND s.raw_payload IS NOT NULL)
           ELSE NULL
         END AS bytes_present
  FROM decisions x
), sources AS (
  SELECT s.company_id,
         count(*) AS source_files,
         count(*) FILTER (WHERE s.raw_payload IS NOT NULL) AS with_bytes,
         count(*) FILTER (WHERE s.retention_purged_at IS NOT NULL) AS already_purged
  FROM gridex_received_sources.sources s
  GROUP BY s.company_id
)
SELECT coalesce(c.company_id, s.company_id) AS company_id,
       coalesce(c.retention_class, 'received_ediel_message_content') AS retention_class,
       coalesce(max(s.source_files), 0) AS source_files,
       coalesce(max(s.with_bytes), 0) AS source_files_with_bytes,
       coalesce(max(s.already_purged), 0) AS source_files_already_purged,
       count(c.target_id) AS decisions,
       count(c.target_id) FILTER (WHERE c.approved AND NOT c.revoked AND NOT c.tombstoned) AS approved_open,
       count(c.target_id) FILTER (WHERE c.approved AND NOT c.revoked AND NOT c.tombstoned
                                    AND c.retain_until IS NOT NULL AND c.retain_until::timestamptz <= now()
                                    AND c.bytes_present IS NOT FALSE) AS purge_eligible_upper_bound
FROM classified c
FULL JOIN sources s ON s.company_id = c.company_id AND c.retention_class = 'received_ediel_message_content'
GROUP BY 1, 2
ORDER BY 1, 2;
