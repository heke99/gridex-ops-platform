# Customer payment method (Staff API)

Independent additive contract:
[`staff-payment-methods-v1.json`](../openapi/staff-payment-methods-v1.json), served at
`/api/v1/openapi/staff-payment-methods-v1.json`. The frozen Staff API releases are unchanged.

| Operation | Scope | Staff permission |
| --- | --- | --- |
| `GET /api/v1/staff/customers/{ref}/payment-method` | `staff_customers.read` | `customers.read` |
| `PATCH /api/v1/staff/customers/{ref}/payment-method` | `staff_customers.write` | `masterdata.write` |

The payment method says how the customer pays. It is not the invoice delivery method.

1. Read the resource. `offered_methods` are the company's methods, `version` guards the next change.
2. Send `{ "method": "swish", "expected_version": 3 }` with an `Idempotency-Key`.
3. The method in use stays in use until staff have changed it at the invoice provider and
   acknowledged it on the customer card (`provider_status`: `waiting_provider_field` →
   `acknowledged`).

`direct_debit` (autogiro) starts as `awaiting_consent`: staff record the customer's written or
electronic consent on the customer card. Never send bank account numbers. No fee applies. Each step
creates the domain event `customer.payment_method_changed`.
