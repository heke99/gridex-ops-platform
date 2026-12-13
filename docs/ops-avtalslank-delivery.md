# OPS owns mail, Avtalslänk owns signing

This is a disabled integration component. It does not replace the customer-card
action, enable sending, or mutate the contract or fullmakt registers.

## Protocol

1. The existing tenant and customer/contract guards must admit the case. Reserve
   a durable OPS command, exclusive writer and stable local document/version
   IDs first. Freeze the same legal and pricing snapshots as OPS online signing;
   include the OPS verifikatsnummer and permitted scopes in the fullmakt's
   original before hashing. An optional fullmakt must not be required for a
   customer who selects the contract-only path.
2. Use a scoped tenant-specific key, create one Avtalslänk envelope with the same
   persistent idempotency key on retry, add the selected recipient and upload up
   to two PDFs. Wait for scanner readiness and capture the reviewed price quote
   and generation. Persist the provider organization/envelope/recipient plus the
   original PDF SHA-256 values by role and the local company/customer/contract
   revision before opening signing. No shared cross-tenant API key.
3. `createAvtalslankOpsClient().openDelivery()` requests the one-recipient,
   caller-delivered case with a stable command UUID. Persist its snapshot
   hash. The existing OPS outbox must own the invitation: reserve one send
   effect with a unique command key, never log the URL, never resend blindly on
   an uncertain provider response, and do not send if the link is absent or
   elapsed. Avtalslänk may send no invitation, reminder or completion mail for
   this mode. Keep expired/cancelled/declined distinct from a signed agreement.
4. Authenticate the raw webhook using `readAvtalslankEvent`. Durably de-duplicate
   its ID, and match the stored tenant mapping, envelope and generation. Only a
   matching completion may enqueue artifact reconciliation; also poll due
   pending cases to recover missed webhooks. Never advance based on a webhook
   alone. `getCompletedArtifacts()` reads the provider's final manifest and
   verifies both the frozen original and downloaded final bytes for each role,
   plus the evidence package independently.
5. The next OPS change must implement a canonical guarded provider-finalize
   command, not reuse the staff-declared signature date import or write
   `signed_at` directly. After required signer assurance/IP and snapshot checks,
   store both files byte-for-byte in the private canonical customer archives,
   read back and verify the hashes, and publish both archive references plus the
   private ZIP to the correct customer through one idempotent finalization.
   Preserve retention/hold policy and prohibit sending a fullmakt onwards
   until canonical validation. No supplier switch or delivery activation is
   authorized by retrieving these artifacts.

Before customer use: verified signer method and trusted original IP provenance,
real worker/staging proof, one invite via actual OPS test outbox, duplicate/late
webhooks, retention/rollback tests, customer-card and portal downloads with
tenant isolation. The provider's existing email approval remains
self-declared; the adapter never promotes forwarded headers or acquisition
of a PDF to identity evidence. No packages, API entitlement or production
configuration are provisioned by this change.

### Review candidate follow-up

`prepareCase()` wires the paid API draft, recipient and PDF upload endpoints
under stable command keys. It stops while scanning, validates the exact draft,
then exposes the price and frozen quote for approval rather than sending or
charging automatically. On retrieval, the adapter also verifies the separately
hashed signer's decision inside the evidence ZIP and requires the provider's
trusted network observation for the same recipient and snapshot. It returns
`held_identity_assurance` for the currently supported self-declared e-mail
method. The OPS canonical mutation must never translate that state to
signed, fullmakt-authorized or active. The contract-only path can omit the
power-of-attorney draft altogether.

### Price review and withdrawal
The OPS adapter verifies the quote's title, message, signing order, duration and
field set as well as the intended parties and documents. The outbox caller
must persist the returned `expiresAt` and check it again before any handoff to
the mail provider; a valid link at API time may expire in the queue.

On withdrawal, fence pending OPS mail first, then use `cancelDelivery` with
the durably saved binding. Only a matching Avtalslänk cancellation receipt
permits OPS to close the external request as cancelled. An in-flight mailing
can still arrive; its revoked link must not allow signing. If approval won
the race, reconcile the authoritative state instead of claiming cancellation.
These requirements are not yet wired into the live OPS customer workflow.

### Durable OPS preparation, no outbound effect

`prepareOpsAvtalslankCase` now reserves the provider command and document IDs
in a service-only ledger **before** creating a draft. The SQL compares the
company, customer, exact updated revision and all three existing frozen
references (publication, price snapshot and legal bundle); a current native
signing link blocks preparation. It holds a four-minute lease and only allows
the current worker to attach the vendor's exact envelope and quote. A lost
response is retried using the same stable IDs; a second browser request cannot
run a competing preparation. The ledger contains no link, recipient details,
PDF bytes or e-mail content. It follows hard deletion of its parent contract.
No existing workflow calls the new RPC and there is no configuration or
automatic activation. The migration requires the ordinary canonical clean
schema capture and its generated outputs before review for release.

A ledger result is **quote available**, not an invitation, acceptance or
completed signature. The future caller must obtain and authorize the frozen
originals using the existing canonical contract/publication readers, resolve
the correct tenant key, and arbitrate the one active provider under the same
contract lock before opening delivery. If a normal OPS request claims the
contract while a draft is prepared, no link exists for the external draft;
the normal signing path remains unchanged. Do not reconnect a stale paid
quote without explicit review. Signed evidence import, deployment qualification,
and customer-card/queue wiring are not part of this migration.
