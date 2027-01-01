import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { internalApiError } from '@/lib/http/apiError'
import { requireAdminApiAccess, requireAdminOperationalCompany } from '@/lib/admin/apiGuards'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'
import { supabaseService } from '@/lib/supabase/service'
import { createCapwayApticClient } from '@/lib/integrations/billing/capway/client'
import { emitDomainEvent } from '@/lib/events/domainEvents'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Row = Record<string, unknown>
const receiptOf = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const withoutRequest = (payload: Row): Row => Object.fromEntries(Object.entries(payload).filter(([key]) => key !== 'dispute_request'))

type Props = { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Props) {
  let providerDisputeSaved = false
  try {
    const { id } = await params
    const body = await request.json().catch(() => ({})) as Record<string, unknown>
    const requestedCompanyId = typeof body.companyId === 'string' ? body.companyId : null
    const access = await requireAdminApiAccess(['billing_underlay.export'], { companyId: requestedCompanyId })
    if (access.response) return access.response
    const companyId = requestedCompanyId?.trim() ? await assertUserCanOperateCompany(access.guard.userId, requestedCompanyId) : await requireAdminOperationalCompany(access.guard)
    const { data: item, error } = await supabaseService.from('invoice_export_items').select('*').eq('company_id', companyId).eq('id', id).single()
    if (error) throw error
    const invoiceGuid = typeof item.provider_invoice_guid === 'string' ? item.provider_invoice_guid : ''
    if (!invoiceGuid) return NextResponse.json({ error: 'Exportposten saknar Capway invoiceGuid.' }, { status: 400 })
    const environment = item.environment
    if (item.provider !== 'capway_aptic' || (environment !== 'production' && environment !== 'test')) {
      return NextResponse.json({
        error: 'Exportposten har ingen giltig Capway-miljö.',
        code: 'invoice_dispute_scope_mismatch',
      }, { status: 409 })
    }
    const currentPayload = receiptOf(item.status_payload)
    // Leverantören har redan tvisten, även när den registrerades där och kvittot saknas här.
    if (item.provider_status === 'disputed') return NextResponse.json({ data: currentPayload.dispute ?? { status: 'disputed', already_registered: true } })
    // Ett tidigare försök nådde kanske leverantören. Då skickas inget nytt förrän någon har stämt av det där.
    const previousId = receiptOf(currentPayload.dispute_request).id
    const retry = body.confirmedNotRegistered === true
    if ((currentPayload.dispute_request || retry) &&
        (!retry || typeof previousId !== 'string' || !previousId || body.requestId !== previousId ||
         ['credited', 'cancelled'].includes(String(item.provider_status)))) {
      return NextResponse.json({
        error: 'Ett bestridande har redan skickats, men svaret är inte bekräftat. Kontrollera hos fakturaleverantören om det är registrerat innan du försöker igen.',
        code: 'invoice_dispute_unconfirmed',
      }, { status: 409 })
    }
    const client = await createCapwayApticClient({ companyId, environment })
    // Skriver ett steg i kvittot utan att röra det som sparats samtidigt av någon annan.
    const saveReceipt = async (change: (payload: Row, providerStatus: unknown) => Row | null) => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const current = await supabaseService.from('invoice_export_items').select('provider_status,status_payload,updated_at').eq('company_id', companyId).eq('id', id).maybeSingle()
        if (current.error) throw current.error
        if (!current.data) throw new Error('Exportpostens aktuella kvitto kunde inte läsas.')
        const snapshot = current.data
        const patch = change(receiptOf(snapshot.status_payload), snapshot.provider_status)
        if (!patch) return
        let update = supabaseService.from('invoice_export_items').update({ ...patch, updated_at: new Date().toISOString() }).eq('company_id', companyId).eq('id', id)
        update = snapshot.updated_at == null ? update.is('updated_at', null) : update.eq('updated_at', snapshot.updated_at)
        // Compare the complete JSONB receipt as well; timestamps alone can collide.
        update = snapshot.status_payload == null ? update.is('status_payload', null) : update.eq('status_payload', JSON.stringify(snapshot.status_payload))
        const receipt = await update.select('id').maybeSingle()
        if (receipt.error) throw receipt.error
        if (receipt.data) return
      }
      throw new Error('Exportpostens kvitto ändrades samtidigt för många gånger.')
    }
    const reservation = { id: randomUUID(), requested_at: new Date().toISOString() }
    let taken = false
    let registered: unknown = null
    // Prövas mot raden som skrivs, så att ett bestridande som blev klart efter läsningen ovan inte skickas en gång till.
    await saveReceipt((payload, providerStatus) => {
      const newReceipt = payload.dispute && JSON.stringify(payload.dispute) !== JSON.stringify(currentPayload.dispute)
      registered = providerStatus === 'disputed' || newReceipt ? payload.dispute ?? { status: 'disputed', already_registered: true } : null
      const other = receiptOf(payload.dispute_request).id
      taken = other !== previousId || (retry && ['credited', 'cancelled'].includes(String(providerStatus)))
      return registered || taken ? null : { status_payload: { ...payload, dispute_request: reservation } }
    })
    if (registered) return NextResponse.json({ data: registered })
    if (taken) return NextResponse.json({ error: 'Fakturan bestrids redan av någon annan. Ladda om sidan.', code: 'invoice_dispute_unconfirmed' }, { status: 409 })
    let result: Row
    try {
      result = await client.dispute(invoiceGuid, { reason: typeof body.reason === 'string' ? body.reason : 'Bestridd via Gridex', disputedAt: reservation.requested_at, isDisputed: true })
    } catch (error) {
      const httpStatus = receiptOf(error).httpStatus
      if (typeof httpStatus === 'number' && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408) {
        // Leverantören avvisade bestridandet, så ett nytt försök är säkert.
        await saveReceipt((payload) => ({ status_payload: withoutRequest(payload) }))
      }
      throw error
    }
    providerDisputeSaved = true
    // The dispute is already registered at the provider; failing to store it locally must not look like success.
    await saveReceipt((payload, providerStatus) => ({
      provider_status: ['credited', 'cancelled'].includes(String(providerStatus)) ? providerStatus : 'disputed',
      status_payload: { ...withoutRequest(payload), dispute: result },
    }))
    await emitDomainEvent({
      companyId,
      eventType: 'invoice.disputed',
      aggregateType: 'invoice_export_item',
      aggregateId: id,
      subjectCustomerId: typeof item.customer_id === 'string' ? item.customer_id : null,
      actorUserId: access.guard.userId,
      source: 'billing_invoice_dispute',
      payload: {
        invoice_export_item_id: id,
        customer_number: typeof item.customer_number === 'string' ? item.customer_number : null,
        reason: typeof body.reason === 'string' ? body.reason : 'Bestridd via Gridex',
        provider_invoice_guid: invoiceGuid,
        status: 'disputed',
      },
      idempotencyKey: `invoice-disputed:${id}`,
    }).catch(() => null)
    return NextResponse.json({ data: result })
  } catch (error) {
    return internalApiError({ context: 'invoice_dispute_failed', error, code: providerDisputeSaved ? 'invoice_dispute_completion_uncertain' : 'invoice_dispute_failed', message: providerDisputeSaved ? 'Bestridandet registrerades hos leverantören, men det lokala kvittot kunde inte bekräftas.' : 'Bestridandet kunde inte registreras.', status: providerDisputeSaved ? 503 : 500 })
  }
}
