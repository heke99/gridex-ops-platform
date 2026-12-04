// finding: GDPR-RESTRICT-06 (ägarbeslut 2026-12-03, 20261203020087)
// Varje utgående webhook klassas per (händelsetyp, mottagarslag) med ändamål
// och en tillåtelselista över fält. Listorna prövas mot de publicerade
// webhookscheman (docs/openapi/website-integration-v1.json och Partner API:s
// WebhookNotification): varje dokumenterat obligatoriskt fält finns med, och
// dokumenterade valfria fält som medvetet inte skickas redovisas uttryckligen.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  WEBHOOK_EVENT_CLASSIFICATIONS, WEBHOOK_EVENT_RECIPIENT_UNCLASSIFIED, WEBHOOK_EVENT_TYPE_UNCLASSIFIED,
  projectWebhookPayloadToAllowedFields, webhookEventClassification, webhookRecipientKind, webhookUnclassifiedReason,
} from '@/lib/integrations/webhookEventClassification'
import { WEBHOOK_EVENT_REGISTRY } from '@/lib/integrations/webhooks'
import { partnerOpenApi } from '@/lib/partner-api/openApi'

type Schema = { required?: string[]; properties?: Record<string, Schema>; $ref?: string }
const website = JSON.parse(readFileSync('docs/openapi/website-integration-v1.json', 'utf8')) as {
  webhooks: Record<string, { post: { requestBody: { content: { 'application/json': { schema: Schema } } } } }>
  components: { schemas: Record<string, Schema> }
}
const resolve = (schema: Schema, schemas: Record<string, Schema>): Schema =>
  schema.$ref ? schemas[schema.$ref.split('/').pop()!] : schema

/** Required dot paths of a schema, including required children of nested objects. */
function requiredPaths(schema: Schema, schemas: Record<string, Schema>, prefix = ''): string[] {
  const resolved = resolve(schema, schemas)
  return (resolved.required ?? []).flatMap((key) => {
    const path = prefix ? `${prefix}.${key}` : key
    const child = resolved.properties?.[key]
    return [path, ...(child ? requiredPaths(child, schemas, path) : [])]
  })
}
function documentedPaths(schema: Schema, schemas: Record<string, Schema>, prefix = ''): string[] {
  const resolved = resolve(schema, schemas)
  return Object.entries(resolved.properties ?? {}).flatMap(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return [path, ...documentedPaths(child, schemas, path)]
  })
}

const NOTICE_TYPES = ['customer_application.accepted', 'customer_application.needs_information',
  'customer_application.status_changed', 'quote.created', 'quote.validated']

describe('klassificering per händelsetyp och mottagarslag', () => {
  it('ansökan och offert: kundavisering via webbplatsen är communications, partner är partner_export', () => {
    for (const eventType of NOTICE_TYPES) {
      expect(webhookEventClassification(eventType, 'website')?.operation, eventType).toBe('communications')
      expect(webhookEventClassification(eventType, 'partner')?.operation, eventType).toBe('partner_export')
    }
  })

  it('varje typ har uttryckligt ändamål och fältlista för varje mottagarslag den klassas för', () => {
    for (const [eventType, byKind] of Object.entries(WEBHOOK_EVENT_CLASSIFICATIONS)) {
      expect(Object.keys(byKind).length, eventType).toBeGreaterThan(0)
      for (const [kind, classification] of Object.entries(byKind)) {
        expect(classification!.purpose.trim().length, `${eventType}|${kind}`).toBeGreaterThan(10)
        expect(classification!.allowedFields, `${eventType}|${kind}`).toEqual(expect.arrayContaining(['event_id', 'event_type', 'data']))
        expect(new Set(classification!.allowedFields).size).toBe(classification!.allowedFields.length)
      }
    }
  })

  it('mottagarslaget följer prenumerationen: partner_api är partner, allt annat är webbplatsen', () => {
    expect(webhookRecipientKind({ source: 'partner_api' })).toBe('partner')
    expect(webhookRecipientKind({ source: 'PARTNER_API' })).toBe('partner')
    expect(webhookRecipientKind({ source: 'website' })).toBe('website')
    expect(webhookRecipientKind({ created_from: 'canonical_tenant_website_provisioning' })).toBe('website')
    expect(webhookRecipientKind(null)).toBe('website')
  })

  it('oklassad typ och okänt mottagarslag ger ingen klassificering och en blockeringsorsak', () => {
    expect(webhookEventClassification('customer.secret_internal', 'website')).toBeNull()
    expect(webhookUnclassifiedReason('customer.secret_internal', 'partner')).toBe(WEBHOOK_EVENT_TYPE_UNCLASSIFIED)
    expect(webhookEventClassification('quote.created', 'email' as never)).toBeNull()
    expect(webhookUnclassifiedReason('quote.created', 'email' as never)).toBe(WEBHOOK_EVENT_RECIPIENT_UNCLASSIFIED)
    expect(webhookEventClassification('__proto__', 'website')).toBeNull()
    expect(webhookEventClassification('quote.created', 'toString' as never)).toBeNull()
  })

  it('varje registrerat datafält för typen får skickas till båda mottagarslagen (utom webbplatsens revisionstoken till partner)', () => {
    for (const [eventType, projection] of Object.entries(WEBHOOK_EVENT_REGISTRY)) {
      for (const kind of ['website', 'partner'] as const) {
        const keys = projection.dataKeys.filter((key) => !(kind === 'partner' && key === 'revision_token'))
        expect(webhookEventClassification(eventType, kind)?.allowedFields, `${eventType}|${kind}`)
          .toEqual(expect.arrayContaining(keys.map((key) => `data.${key}`)))
      }
    }
  })
})

describe('fältlistorna mot publicerade webhookscheman', () => {
  const schemas = website.components.schemas
  const documented = Object.values(website.webhooks).map((hook) => resolve(hook.post.requestBody.content['application/json'].schema, schemas))
  const byEvent = Object.fromEntries(documented.map((schema) => [
    (schema.properties!.event_type as Schema & { const: string }).const, schema]))

  it('webbplatsens tre dokumenterade händelser: varje obligatoriskt fält finns i listan', () => {
    expect(Object.keys(byEvent).sort()).toEqual(['contracts.publication.changed', 'customer_application.status_changed', 'supplier_switch.updated'])
    for (const [eventType, schema] of Object.entries(byEvent)) {
      const allowed = webhookEventClassification(eventType, 'website')!.allowedFields
      expect(allowed, eventType).toEqual(expect.arrayContaining(requiredPaths(schema, schemas)))
    }
  })

  it('redovisad avvikelse: delivery_id är tillåtet men odokumenterat i två scheman och tas där bort av schemaprojektionen', () => {
    const undocumented = Object.fromEntries(Object.entries(byEvent).map(([eventType, schema]) => {
      const paths = new Set(documentedPaths(schema, schemas))
      return [eventType, webhookEventClassification(eventType, 'website')!.allowedFields.filter((path) => !paths.has(path))]
    }))
    expect(undocumented).toEqual({
      'contracts.publication.changed': [],
      'customer_application.status_changed': ['delivery_id'],
      'supplier_switch.updated': ['delivery_id'],
    })
  })

  it('redovisade avvikelser: dokumenterade valfria fält som medvetet inte skickas till webbplatsen', () => {
    const omitted = Object.fromEntries(Object.entries(byEvent).map(([eventType, schema]) => {
      const allowed = new Set(webhookEventClassification(eventType, 'website')!.allowedFields)
      return [eventType, documentedPaths(schema, schemas).filter((path) => !allowed.has(path)).sort()]
    }))
    expect(omitted).toEqual({
      'contracts.publication.changed': ['customer', 'customer.customer_number', 'customer.customer_reference'],
      'customer_application.status_changed': ['data.customer_number', 'data.customer_reference'],
      'supplier_switch.updated': ['data.customer_number', 'data.customer_reference'],
    })
  })

  it('partnermottagare: WebhookNotifications obligatoriska fält finns i varje partnerlista', () => {
    const partnerSchemas = partnerOpenApi.components.schemas as unknown as Record<string, Schema>
    const required = requiredPaths(partnerSchemas.WebhookNotification, partnerSchemas)
    expect(required).toEqual(expect.arrayContaining(['event_id', 'event_type', 'created_at', 'resource.type', 'resource.reference', 'data', 'api_version', 'delivery_id']))
    for (const [eventType, byKind] of Object.entries(WEBHOOK_EVENT_CLASSIFICATIONS)) {
      expect(byKind.partner?.allowedFields, eventType).toEqual(expect.arrayContaining(required))
    }
  })
})

describe('projektion till tillåtna fält', () => {
  const allowed = webhookEventClassification('customer_application.status_changed', 'website')!.allowedFields
  const stored = {
    event_id: 'event_0123456789abcdef0123456789abcdef', delivery_id: 'delivery_0123456789abcdef0123456789abcdef',
    event_type: 'customer_application.status_changed', created_at: '2026-12-03T10:00:00Z',
    organization_reference: 'organization_syntheticpublicreference123456', environment: null,
    subject_customer_id: '00000000-0000-4000-8000-000000000010',
    aggregate: { type: 'website_customer_application', reference: 'A-1', aggregate_id: '00000000-0000-4000-8000-000000000011' },
    customer: { customer_reference: 'customer_x', customer_number: 'K-1', email: 'eva@example.test', personal_number: '198001011234' },
    data: { application_number: 'A-1', status: 'processing', workflow_state: 'received', event_code: 'received',
      next_step: null, phone: '0701234567', address: { street: 'Storgatan 1' }, tags: ['a'] },
    contract_schema_version: '2026-12-01.2',
  }

  it('tar bort personuppgifter och interna id:n men behåller obligatoriska fält och ordning', () => {
    const projected = projectWebhookPayloadToAllowedFields(stored, allowed)
    expect(projected).toEqual({
      event_id: stored.event_id, delivery_id: stored.delivery_id, event_type: stored.event_type, created_at: stored.created_at,
      organization_reference: stored.organization_reference, environment: null,
      aggregate: { type: 'website_customer_application', reference: 'A-1' },
      customer: { customer_reference: 'customer_x', customer_number: 'K-1' },
      data: { application_number: 'A-1', status: 'processing', workflow_state: 'received', event_code: 'received', next_step: null },
      contract_schema_version: '2026-12-01.2',
    })
    expect(Object.keys(projected)).toEqual(Object.keys(stored).filter((key) => key in projected))
    const body = JSON.stringify(projected)
    for (const secret of ['eva@example.test', '198001011234', '0701234567', 'Storgatan', '00000000-0000-4000-8000-00000000001']) {
      expect(body).not.toContain(secret)
    }
    for (const path of requiredPaths(website.components.schemas.CustomerApplicationStatusChangedWebhook, website.components.schemas)) {
      expect(path.split('.').reduce<unknown>((value, key) => (value as Record<string, unknown>)?.[key], projected), path).toBeDefined()
    }
  })

  it('ett objekt på en tillåten bladväg blir inte en bärare av otillåtna fält', () => {
    expect(projectWebhookPayloadToAllowedFields({ data: { status: { name: 'Eva' } }, event_id: 'e' }, ['event_id', 'data', 'data.status']))
      .toEqual({ event_id: 'e', data: { status: {} } })
    expect(projectWebhookPayloadToAllowedFields({ event_id: 'e' }, ['event_id', 'data', 'data.status'])).toEqual({ event_id: 'e' })
  })

  it('partnerkuvertet: offertens partnerlista behåller resource och api_version men inte webbplatsens fält', () => {
    const partner = webhookEventClassification('quote.created', 'partner')!.allowedFields
    expect(projectWebhookPayloadToAllowedFields({
      event_id: 'event_x', event_type: 'quote.created', created_at: 't', organization_reference: 'organization_x',
      resource: { type: 'quote', reference: 'Q-1' }, data: { quote_reference: 'Q-1', applicant_email: 'eva@example.test' },
      api_version: '2026-08-17.1', delivery_id: 'delivery_x',
    }, partner)).toEqual({
      event_id: 'event_x', event_type: 'quote.created', created_at: 't',
      resource: { type: 'quote', reference: 'Q-1' }, data: { quote_reference: 'Q-1' }, api_version: '2026-08-17.1', delivery_id: 'delivery_x',
    })
  })
})
