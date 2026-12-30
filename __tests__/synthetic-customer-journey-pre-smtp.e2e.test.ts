import { selectedAddressFact, selectedInvoiceeFact } from './fixtures/prodat-ud'
import { describe, expect, it } from 'vitest'
import { ApplicationSchema } from '@/lib/website/customerApplicationSchemas'
import { contractLegalMailEvidenceReady } from '@/lib/website/contractLegalMailEvidence'
import { buildAgreementPdfAttachment } from '@/lib/customer-contracts/agreementPdf'
import { DEFAULT_EMAIL_TEMPLATES, type CompanyEmailTemplate } from '@/lib/email/emailTemplates'
import {
  EMAIL_EVENT_VARIABLE_CONTRACTS,
  sampleEmailVariablesForEvent,
} from '@/lib/email/eventVariableContracts'
import { renderEmailTemplate } from '@/lib/email/templateRenderer'
import { buildZ03Segments } from '@/lib/ediel/prodat/z03'
import { evaluateCertificateStatus } from '@/lib/ediel/security/certificateStatus'
import { readModuleFamily } from '@/__tests__/helpers/read-module-family'

function canonicalTemplate(templateKey: string): CompanyEmailTemplate {
  const row = DEFAULT_EMAIL_TEMPLATES.find((item) => item.template_key === templateKey)
  if (!row) throw new Error(`synthetic_missing_template:${templateKey}`)
  return {
    id: `synthetic:${templateKey}`,
    company_id: '00000000-0000-4000-8000-000000000001',
    template_key: row.template_key,
    name: row.name,
    subject: row.subject,
    body_html: row.body_html,
    body_text: row.body_text,
    language: 'sv',
    is_active: true,
    created_at: '2026-08-19T10:00:00.000Z',
    updated_at: '2026-08-19T10:00:00.000Z',
  }
}

describe('synthetic customer journey stops immediately before external SMTP', () => {
  it('walks application -> legal evidence -> PDF -> all customer mail -> switch Z03 -> recipient certificate gate', () => {
    const acceptedAt = '2026-08-19T10:00:00.000Z'
    const termsId = '00000000-0000-4000-8000-000000000101'
    const poaId = '00000000-0000-4000-8000-000000000102'
    const termsHash = 'a'.repeat(64)
    const poaHash = 'b'.repeat(64)

    const application = ApplicationSchema.parse({
      offer_reference: 'synthetic-offer-v1',
      settlement: {
        model: 'market_hourly',
        customer_accepts: 'pricing_model',
        energy_price_locked_at_signup: false,
        uses_actual_metered_consumption: true,
        market_data_role: 'indicative_preview_only',
        settlement_resolution: 'hour',
      },
      customer: {
        customer_type: 'private',
        first_name: 'Anna',
        last_name: 'Andersson',
        full_name: 'Anna Andersson',
        personal_number: '199001011234',
        email: 'anna.synthetic@example.invalid',
        phone: '+46700000000',
      },
      site: {
        facility_id: '735999999999999999',
        street: 'Testgatan 1',
        postal_code: '11122',
        city: 'Stockholm',
        price_area_code: 'SE3',
        grid_area_code: 'STH',
        move_in_date: '2026-09-01',
      },
      metering_point: {
        metering_point_id: '735999999999999999',
        price_area_code: 'SE3',
        grid_area_code: 'STH',
      },
      contract: {
        contract_name: 'Rörligt elavtal',
        contract_type: 'spot_hourly',
        requested_start_date: '2026-09-01',
        monthly_fee_sek: 49,
        spot_markup_ore_per_kwh: 11,
      },
      consents: {
        terms: true,
        privacy_policy: true,
        withdrawal: true,
        power_of_attorney: true,
        price_terms: true,
      },
      legalAcceptances: [
        {
          requirement_code: 'terms',
          document_reference: `legal_bundle_document:${termsId}`,
          document_version: '1',
          document_hash: termsHash,
          accepted: true,
          accepted_at: acceptedAt,
        },
        {
          requirement_code: 'power_of_attorney',
          document_reference: `legal_bundle_document:${poaId}`,
          document_version: '1',
          document_hash: poaHash,
          accepted: true,
          accepted_at: acceptedAt,
        },
      ],
      powerOfAttorney: {
        accepted: true,
        signerName: 'Anna Andersson',
        signerIdentityNumber: '199001011234',
        method: 'website_acceptance',
        scope: ['supplier_switch', 'facility_information_lookup'],
        acceptedAt,
        textVersionId: poaId,
      },
    })

    if (!application.site) throw new Error('synthetic_application_site_required')

    expect(application.customer.first_name).toBe('Anna')
    expect(application.settlement.model).toBe('market_hourly')
    expect(application.powerOfAttorney?.scope).toContain('supplier_switch')

    const legalVersions = [
      { id: termsId, type: 'terms', title: 'Allmänna villkor', version: '1', body: 'Villkor', published_at: acceptedAt },
      { id: poaId, type: 'power_of_attorney', title: 'Fullmakt', version: '1', body: 'Fullmakt för leverantörsbyte', published_at: acceptedAt },
    ]
    expect(contractLegalMailEvidenceReady({
      legalVersions,
      acceptanceIds: { [termsId]: 'acceptance-terms', [poaId]: 'acceptance-poa' },
    })).toBe(true)

    const pdf = buildAgreementPdfAttachment({
      companyName: 'Gridex El AB',
      brandName: 'Gridex',
      organizationNumber: '559000-0000',
      companyAddress: 'Sverige',
      companySupportEmail: 'support@gridex.se',
      companyWebsite: 'https://gridex.se',
      customerName: 'Anna Andersson',
      customerEmail: 'anna.synthetic@example.invalid',
      customerNumber: 'DX-900001',
      contractNumber: 'AV-900001',
      contractName: 'Rörligt elavtal',
      contractType: 'spot_hourly',
      signedAt: acceptedAt,
      startsAt: '2026-09-01',
      withdrawalDeadline: '2026-09-02T10:00:00.000Z',
      offerReference: 'synthetic-offer-v1',
      monthlyFeeSek: 49,
      spotMarkupOrePerKwh: 11,
      legalVersions: legalVersions.map((item) => ({
        type: item.type,
        title: item.title,
        version: item.version,
        id: item.id,
        body: item.body,
      })),
      signatureSnapshotSha256: 'c'.repeat(64),
    })
    expect(pdf.contentType).toBe('application/pdf')
    expect(pdf.filename).toContain('AV-900001')
    expect(Buffer.from(String(pdf.content), 'base64').subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')

    for (const contract of Object.values(EMAIL_EVENT_VARIABLE_CONTRACTS)) {
      const rendered = renderEmailTemplate(
        canonicalTemplate(contract.templateKey),
        sampleEmailVariablesForEvent(contract.eventKey),
        { eventKey: contract.eventKey },
      )
      expect(rendered.subject.trim().length, contract.eventKey).toBeGreaterThan(0)
      expect(rendered.html, contract.eventKey).not.toContain('{{')
      expect(rendered.text, contract.eventKey).not.toContain('{{')
    }

    const z03 = buildZ03Segments({
      mode: 'production',
      generatedAt: new Date(acceptedAt),
      variant: 'L',
      context: {
        code: 'Z03',
        reasonForTransaction: 'Z22',
        bgmReference: 'SYNTH-Z03-900001',
        transactionReference: 'SWITCH-900001',
        senderEdielId: '21660',
        // The supplier behind the ombud is the legal NAD+FR sender.
        legalSenderId: '12345',
        receiverEdielId: '99999',
        legalReceiverId: '44444',
        customerName: 'Anna Andersson',
        customerId: '199001011234',
        customerIdCodeListQualifier: 'SE2',
        meterPointId: '735999999999999999',
        gridAreaId: 'STH',
        startDate: '2026-09-01',
        customerAddress: 'Testgatan 1',
        customerCity: 'Stockholm',
        customerPostalCode: '11122',
        customerCountry: 'SE',
        siteAddress: application.site.street,
        siteCity: application.site.city,
        sitePostalCode: application.site.postal_code,
        siteCountry: 'SE',
        powerOfAttorneyReference: 'POA-SYNTH-900001',
        dependentConditionFacts: {
          endUserAddressAvailable: true,
          endUserAddressObjects:[selectedAddressFact('735999999999999999','00000000-0000-4000-8000-000000000001','9','199001011234',['Testgatan 1'],'SE2')],invoiceeObjects:[selectedInvoiceeFact('735999999999999999','00000000-0000-4000-8000-000000000001','9','199001011234',['Testgatan 1'],'SE2','11122','Stockholm')],
          invoiceeAddressDiffersFromEndUser: false,
          byCell: {
            'Z03:233': true,
            'Z03:234': true,
          },
        },
      },
    })
    expect(z03.issues.filter((issue) => issue.severity === 'error')).toEqual([])
    expect(z03.segments.some((segment) => segment.startsWith('BGM+Z03+'))).toBe(true)
    expect(z03.segments.filter(segment => segment.startsWith('NAD+DO+'))).toEqual(['NAD+DO+44444:160:SVK+++++++SE'])
    expect(z03.segments).toContain('NAD+FR+12345:160:SVK+++++++SE')
    expect(z03.segments.some((segment) => segment.startsWith('NAD+FR+21660'))).toBe(false)
    expect(z03.segments.some((segment) => segment.includes('735999999999999999'))).toBe(true)
    expect(z03.segments.some((segment) => segment.startsWith('RFF+ANJ:POA-SYNTH-900001'))).toBe(true)
    expect(z03.segments.some((segment) => segment.startsWith('NAD+UD+199001011234:SE2:260++Anna Andersson'))).toBe(true)
    expect(z03.segments).toContain('NAD+IT+735999999999999999::9+++Testgatan 1+Stockholm++11122+SE')

    const certificate = evaluateCertificateStatus({
      usage: 'outbound_recipient',
      purpose: 'encryption',
      status: 'active',
      valid_from: '2026-01-01T00:00:00.000Z',
      valid_to: '2030-01-01T00:00:00.000Z',
    }, new Date(acceptedAt))
    expect(certificate.isUsableForSmime).toBe(true)

    const transportSource = readModuleFamily('lib/ediel/transport/index.ts')
    // The transport now sends through the dispatch fence. Keep this source
    // contract tied to the S/MIME branch and follow the real helper chain.
    const fenceStart = transportSource.indexOf('const sendFenced =')
    expect(fenceStart).toBeGreaterThan(-1)
    const fenceEnd = transportSource.indexOf('} : input,', fenceStart)
    expect(fenceEnd).toBeGreaterThan(fenceStart)
    const fence = transportSource.slice(fenceStart, fenceEnd)
    expect(fence).toMatch(/recheck\?: RecipientCheck\) => \{[\s\S]*?if \(boundAck\) await recheckAck\(\)\s+if \(checkE73\) await recheckE73\(\)\s+return sendCorrectionFencedEmail\(prodatSenderProfile \|\| checkZ03 \|\| checkZ01 \|\| checkZ08H \|\| controlledBinding \|\| protectedCustomer \|\| checkE73 \|\| boundAck \|\| recheck \? \{/)
    const finalGate = fence.indexOf('finalProviderGate: async actual =>')
    const recheck = fence.indexOf('const assertStillCurrent = await recheck?.(actual)')
    const controlled = fence.indexOf('await assertControlledLiveSendAllowed(')
    expect(finalGate).toBeGreaterThan(-1)
    expect(recheck).toBeGreaterThan(finalGate)
    expect(controlled).toBeGreaterThan(recheck)
    const agreement = fence.indexOf('await recheckE73()', finalGate)
    expect(agreement).toBeGreaterThan(controlled)
    const lookup = fence.indexOf('await checkZ01?.()', finalGate)
    const supply = fence.indexOf('await checkZ03?.()', finalGate)
    expect(lookup).toBeGreaterThan(agreement)
    expect(supply).toBeGreaterThan(lookup)
    expect(fence.indexOf('await assertStillCurrent?.()')).toBeGreaterThan(supply)
    const senderGate = fence.indexOf('if (prodatSenderProfile) {', finalGate)
    const senderCheck = fence.indexOf('await assertCurrentProdatSender(message, prodatSenderProfile)', finalGate)
    expect(senderGate).toBeGreaterThan(supply)
    expect(senderCheck).toBeGreaterThan(senderGate)
    expect(fence.indexOf('await assertStillCurrent?.()')).toBeGreaterThan(senderCheck)
    const smimeStart = transportSource.indexOf("else if (mimeMode === 'ediel-smime-enveloped')")
    expect(smimeStart).toBeGreaterThan(-1)
    const smimeEnd = transportSource.indexOf('} else if', smimeStart + 1)
    expect(smimeEnd).toBeGreaterThan(smimeStart)
    const smimeBranch = transportSource.slice(smimeStart, smimeEnd)
    const scoped = smimeBranch.indexOf('await withTransportExceptionCertificateScope(')
    const resolver = 'resolveOutboundRecipientCertificate(recipientInput)'
    const resolverUse = smimeBranch.indexOf(resolver)
    const encryptionUse = smimeBranch.indexOf('await encryptSmimeEnvelopedData')
    const recipientGate = smimeBranch.indexOf('if (!cmsRecipientInfo.expectedReceiverPresent)')
    const recipientRejection = smimeBranch.indexOf('throw new Error(', recipientGate)
    const smtpUse = smimeBranch.indexOf('await sendFenced(')
    expect(scoped).toBeGreaterThan(-1)
    expect(resolverUse).toBeGreaterThan(scoped)
    expect(encryptionUse).toBeGreaterThan(resolverUse)
    expect(recipientGate).toBeGreaterThan(encryptionUse)
    expect(recipientRejection).toBeGreaterThan(recipientGate)
    const verifier = smimeBranch.indexOf('const verifyEncryptedRecipient: RecipientCheck = async actual =>')
    const secondLookup = smimeBranch.indexOf(resolver, verifier)
    expect(verifier).toBeGreaterThan(recipientRejection)
    expect(secondLookup).toBeGreaterThan(verifier)
    expect(smtpUse).toBeGreaterThan(secondLookup)
    expect(smimeBranch.slice(smtpUse)).toContain('}, transportException || boundAck ? undefined : verifyEncryptedRecipient)')

    const fenceSource = readModuleFamily('lib/ediel/sources/correctionOutboundDispatch.ts')
    expect(fenceSource).toContain("from '@/lib/email/sendEdielEmail'")
    expect(fenceSource).toContain('if(!potential)return sendGenericFencedEdielEmail(input,context)')
    const archiveEntry=fenceSource.indexOf('const entry={archiveContext:')
    const fencedProvider=fenceSource.indexOf('await sendEdielEmail(input,entry)')
    expect(archiveEntry).toBeGreaterThan(-1)
    expect(fencedProvider).toBeGreaterThan(archiveEntry)
    expect(fenceSource).toContain('beforeProviderCall:')
    const helperSource = readModuleFamily('lib/email/sendEdielEmail.ts')
    const archiveUse = helperSource.indexOf('await archiveTransportRawMime(raw, entry.archiveContext)')
    const providerUse = helperSource.indexOf('await transporter.sendMail(')
    expect(archiveUse).toBeGreaterThan(-1)
    expect(providerUse).toBeGreaterThan(archiveUse)
  })
})
