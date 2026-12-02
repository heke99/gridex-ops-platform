# Invoice providers and invoice files (OPS)

Each organization chooses how its approved invoices reach the invoice provider. The choice is made in
OPS under **Fakturering → Integrationer** and applies to that organization only.

| Provider | How invoices are delivered | Status |
|---|---|---|
| Capway | Each approved invoice is sent through Capway's API. | Available (test environment in use) |
| Nordfin | Approved invoices are collected into an immutable Nordfin XML file (with CSV/Excel/JSON copies). | Available |
| Fil till fakturaleverantör (`file_export`) | Neutral file for organizations already on it. | Not newly selectable since `20261010100000` ("Välj Nordfin eller Capway."); existing selections keep working |

**Invoice numbers in Nordfin files.** Every invoice in a Nordfin file carries a stored legal invoice number. When the
file is created, approved invoices without a number receive one from the organization's qualified internal issuer
series (explicit seller, environment, `issue_authority=internal_issuer` and an existing series; a series is never
created automatically). The number is stored on the invoice, written to the audit log and reused by every later
file, download and customer view. Without a qualified series the file is refused with
`nordfin_invoice_number_required` and nothing is written (`20261202170010`).

## Setup

1. Choose provider and environment (test or production) and save. Changing provider or environment
   turns sending off; it is blocked while an export run is open.
2. Capway: run **Testa Aptic-anslutning**. Sending can only be activated after a passed test.
   File: no credentials are needed; the connection is ready at once.
3. Activate sending. Every step is written to the audit log.

Invoices are never sent to a provider the organization has not selected, or to another environment
than the selected one. There is no default provider.

## Invoice files

On **Fakturor**, approve the invoices for the month and press **Skapa fakturafil**.

- Every invoice passes the same checks as an API send (underlay, locked pricing, amounts, price area).
- An invoice can be in exactly one file. File creation stores an archive receipt. If an invoice
  changed in the meantime, no file is created.
- A newly created file waits for verified handoff before it can count as delivered. The file receipt
  and its bytes stay available for replay. Existing archive bytes and historical receipts are preserved.
- A file is immutable. Every download of the same file returns the same content.
- Formats: CSV (semicolon separated, UTF-8 with BOM), Excel (.xlsx) and JSON.
- Payment term: 20 days from the invoice date (Europe/Stockholm).

### Columns (CSV/Excel)

| Column | Content |
|---|---|
| Fakturanummer | Assigned legal invoice number. Blank for a neutral file when no number has been assigned. |
| Kundnummer, Kundnamn, Kundtyp | From the customer card (`private` / `business`) |
| Person-/organisationsnummer | Personal number for private customers, organization number for business customers |
| Fakturamottagare, Faktura-e-post, Referens, Gatuadress, Postnummer, Ort, Land | Invoice delivery as resolved when the invoice was prepared |
| Fakturamånad, Period från, Period till, Elområde | Billing period and price area |
| Förbrukning kWh | Consumption |
| Belopp exkl moms, Moms, Belopp inkl moms, Valuta | Amounts in SEK, two decimals |
| Fakturadatum, Förfallodatum | `YYYY-MM-DD` |
| Gridex-ID | Stable identifier of the invoice export item in Gridex |
| Fakturareferens | Canonical invoice reference in new neutral files, distinct from the recipient’s Referens |

Text that starts with `=`, `+`, `-` or `@` is prefixed with `'` so spreadsheet programs never run it
as a formula.

### JSON

`{ "format": "gridex_invoice_file_v1", "file_id", "billing_month", "created_at", "rows_sha256", "invoices": [...] }`.
Each invoice has the fields above plus `lines` (description, quantity, unit, unit price excl. VAT,
amount excl. VAT). `rows_sha256` identifies the exact content of the file. New neutral files include
`renderer_version: "gridex_neutral_invoice_file_bytes_v2"` and `invoice_reference`. An unassigned
`invoice_number` is `null`. Archived files retain the version and bytes saved when they were created.
