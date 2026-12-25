import { createHash } from 'crypto'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { canonicalSwedishOrganizationNumber, canonicalSwedishPersonalNumber, isValidSwedishFacilityId } from '@/lib/identity/swedish'

export type DocumentExtractionResult = {
  extractedFields: Record<string, unknown>
  fieldConfidence: Record<string, number>
  detectedSignatures: Array<Record<string, unknown>>
  detectedAuthorizations: Array<Record<string, unknown>>
  detectedSites: Array<Record<string, unknown>>
  detectedInvoiceAddress: Record<string, unknown>
  parserWarnings: Array<Record<string, unknown>>
}

function matchOne(text: string, pattern: RegExp): string | null {
  const match = text.match(pattern)
  return match?.[1]?.trim() || null
}

function confidence(value: unknown, score: number): number {
  return value ? score : 0
}

export function extractContractOrAuthorizationFields(rawText: string): DocumentExtractionResult {
  const text = rawText.replace(/\s+/g, ' ').trim()
  const personalOrOrg = matchOne(text, /(?:personnummer|org(?:anisations)?nummer|pnr|orgnr)[:\s]*([0-9\-]{6,13})/i)
  const email = matchOne(text, /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i)
  const phone = matchOne(text, /(?:telefon|mobil)[:\s]*([+0-9][0-9\s\-]{6,18})/i)
  const facilityId = matchOne(text, /(?:anl[äa]ggnings(?:id|-id)?|anl id)[:\s]*([0-9A-Z\-]{6,32})/i)
  const meteringPointId = matchOne(text, /(?:m[äa]tpunkt(?:sid|-id)?|metering point)[:\s]*([0-9A-Z\-]{8,40})/i)
  const customerName = matchOne(text, /(?:kund|namn|avtalspart)[:\s]*([A-ZÅÄÖa-zåäö][A-ZÅÄÖa-zåäö\s\-]{2,80})/i)
  const invoiceAddress = matchOne(text, /(?:fakturaadress|faktureringsadress)[:\s]*([^\.]{8,120})/i)
  const signatureDetected = /signatur|underskrift|bankid|signerad|signed/i.test(text)
  const authorizationDetected = /fullmakt|ombud|behörig|authorization|power of attorney/i.test(text)
  // A number read from a document is only a candidate. Without a valid check
  // digit it is most likely misread, so it gets low confidence and a warning.
  const identityValid = personalOrOrg
    ? Boolean(canonicalSwedishPersonalNumber(personalOrOrg) ?? canonicalSwedishOrganizationNumber(personalOrOrg))
    : true
  const facilityValid = facilityId ? isValidSwedishFacilityId(facilityId) : true

  return {
    extractedFields: {
      customerName,
      personalOrOrgNumber: personalOrOrg,
      email,
      phone,
      facilityId,
      meteringPointId,
    },
    fieldConfidence: {
      customerName: confidence(customerName, 0.55),
      personalOrOrgNumber: confidence(personalOrOrg, identityValid ? 0.78 : 0.2),
      email: confidence(email, 0.9),
      phone: confidence(phone, 0.72),
      facilityId: confidence(facilityId, facilityValid ? 0.74 : 0.2),
      meteringPointId: confidence(meteringPointId, 0.82),
      invoiceAddress: confidence(invoiceAddress, 0.6),
    },
    detectedSignatures: signatureDetected ? [{ type: 'signature_or_bankid_marker', confidence: 0.64 }] : [],
    detectedAuthorizations: authorizationDetected ? [{ type: 'authorization_text_marker', confidence: 0.68 }] : [],
    detectedSites: facilityId || meteringPointId ? [{ facilityId, meteringPointId, confidence: 0.7 }] : [],
    detectedInvoiceAddress: invoiceAddress ? { raw: invoiceAddress, confidence: 0.6 } : {},
    parserWarnings: [
      ...(identityValid ? [] : [{ field: 'personalOrOrgNumber', code: 'identity_check_digit_invalid', message: 'Person- eller organisationsnumret har ingen giltig kontrollsiffra och är troligen feltolkat.' }]),
      ...(facilityValid ? [] : [{ field: 'facilityId', code: 'facility_id_invalid', message: 'Anläggnings-ID:t är inte ett giltigt svenskt GSRN (18 siffror, 735999, kontrollsiffra) och är troligen feltolkat.' }]),
    ],
  }
}

export function hasPowerOfAttorney(raw: string): boolean {
  return /fullmakt|power\s+of\s+attorney/iu.test(raw)
}

// Håll isär kund och mottagare även när rubriken saknar skiljetecken.
async function recipientAssessment(companyId: string, raw: string) {
  const grant = [...raw.matchAll(/\bger\s+(?:jag|vi)\s+([^\n]*?)\s+fullmakt\b/giu)]
  const blocks = raw.split(/\b(?:befullmäktigad(?:\s*\(ombud\))?|fullmaktstagare(?:n)?|fullmaktshavare(?:n)?|ombud\b)[ \t]*:?[ \t]*/iu)
  if (blocks.length + grant.length === 1) return 'unidentified'
  if (blocks.length + grant.length !== 2) return 'ambiguous'
  const recipient = (grant[0]?.[1] ?? blocks[1])
    .split(/\r?\n[ \t]*(?:kund(?:en|ens|uppgifter)?|uppgifter om kunden)\b/iu)[0].trimStart()
  const section = recipient.split(/\r?\n\s*\r?\n|\b(?:omfattning|fullmaktsgivare(?:n)?|kund(?:en|ens)?(?=\s*:|\s+org))\b/iu)[0]
  const matches = [...section.matchAll(/(?:\b(?:organisationsnummer|org\.?\s*nr\.?)\s*:?\s*\(?|\()\s*((?:16)?\d{6}[- ]?\d{4})(?!\d)/giu)]
  if (!matches.length) return 'unidentified'
  if (matches.length !== 1) return 'ambiguous'
  const candidate = canonicalSwedishOrganizationNumber(matches[0][1])
  if (!candidate) return 'ambiguous'
  const {data,error} = await supabaseService.from('companies').select('id,org_number').eq('id',companyId).maybeSingle()
  if (error) throw error
  const expected = data?.id===companyId && canonicalSwedishOrganizationNumber(data.org_number)
  if (!expected) return 'ambiguous'
  return candidate===expected ? 'match' : 'mismatch'
}

export async function createDocumentAiExtraction(input: {
  companyId: string
  actorUserId: string
  customerId?: string | null
  sourceFileName?: string | null
  rawText: string
  reviewNotes?: string | null
  parserVendor?: string | null
  parserVersion?: string | null
  storagePath?: string | null
  mimeType?: string | null
  rawExtractedJson?: Record<string, unknown> | null
  normalizedRows?: Array<Record<string, unknown>> | null
  parserWarnings?: Array<Record<string, unknown>> | null
  boundingBoxes?: Record<string, unknown> | null
}) {
  await requireCompanyOperationalForWrites(input.companyId)
  // The customer comes from the form, so it must belong to the company.
  if (input.customerId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.customerId)) {
      throw new Error('Kunden hittades inte i bolaget.')
    }
    const { data: customer, error: customerError } = await tenantSelect(input.companyId, 'customers', 'id')
      .eq('id', input.customerId)
      .maybeSingle()
    if (customerError) throw customerError
    if (!customer) throw new Error('Kunden hittades inte i bolaget.')
  }
  const result = extractContractOrAuthorizationFields(input.rawText)
  if (hasPowerOfAttorney(input.rawText)) {
    result.extractedFields.recipientAssessment = await recipientAssessment(input.companyId,input.rawText)
  }
  const sourceFileSha256 = createHash('sha256').update(input.rawText).digest('hex')
  const { data, error } = await supabaseService
    .from('document_ai_extractions')
    .insert({
      company_id: input.companyId,
      customer_id: input.customerId ?? null,
      source_file_name: input.sourceFileName ?? null,
      raw_text: input.rawText,
      status: 'needs_review',
      ocr_status: 'staged',
      parser_vendor: input.parserVendor ?? 'gridex_regex_staging',
      parser_version: input.parserVersion ?? 'regex-v1',
      source_file_sha256: sourceFileSha256,
      storage_path: input.storagePath ?? null,
      mime_type: input.mimeType ?? null,
      raw_extracted_json: input.rawExtractedJson ?? { rawText: input.rawText },
      normalized_rows: input.normalizedRows ?? [],
      parser_warnings: [...(input.parserWarnings ?? []), ...result.parserWarnings],
      bounding_boxes: input.boundingBoxes ?? {},
      conflict_reasons: [],
      extracted_fields: result.extractedFields,
      field_confidence: result.fieldConfidence,
      detected_signatures: result.detectedSignatures,
      detected_authorizations: result.detectedAuthorizations,
      detected_sites: result.detectedSites,
      detected_invoice_address: result.detectedInvoiceAddress,
      review_notes: input.reviewNotes ?? 'Staged extraction. Masterdata ändras först efter manuell review/approve.',
      created_by: input.actorUserId,
    })
    .select('*')
    .single()

  if (error) throw error
  return data as Record<string, unknown>
}

export async function reviewDocumentAiExtraction(input: {
  companyId: string
  actorUserId: string
  extractionId: string
  status: 'needs_review' | 'approved_for_manual_create' | 'rejected' | 'approved_for_apply'
  reviewNotes?: string | null
  recipientConfirmed?: boolean
}) {
  let notes = input.reviewNotes ?? null
  let checkedHash: string | null = null
  if (input.status==='approved_for_apply' || input.status==='approved_for_manual_create') {
    const {data,error} = await supabaseService.from('document_ai_extractions').select('raw_text,source_file_sha256')
      .eq('company_id',input.companyId).eq('id',input.extractionId).maybeSingle()
    if (error || !data) throw new Error('Dokumentet hittades inte i bolaget.')
    checkedHash = data.source_file_sha256
    if (hasPowerOfAttorney(data.raw_text ?? '')) {
      const assessment = await recipientAssessment(input.companyId,data.raw_text)
      if (assessment === 'mismatch') throw new Error('Fullmakten är ställd till ett annat bolag.')
      if (assessment !== 'match') {
        if (input.recipientConfirmed !== true || !notes?.trim() || !input.actorUserId.trim()) {
          throw new Error('Bekräfta fullmaktens mottagare i originalet och ange skälet.')
        }
        notes = 'Originalet kontrollerat. Fullmakten gäller valt bolag. ' + notes.trim()
      }
    }
  }
  const update = supabaseService.from('document_ai_extractions')
    .update({
      status: input.status,
      review_notes: notes,
      reviewed_by: input.actorUserId,
      reviewed_at: new Date().toISOString(),
      approved_by: input.status === 'approved_for_apply' ? input.actorUserId : null,
      approved_at: input.status === 'approved_for_apply' ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq('company_id', input.companyId)
    .eq('id', input.extractionId)
  if (checkedHash) update.eq('source_file_sha256', checkedHash)
  const { data, error } = await update.select('*')
    .single()

  if (error) throw error
  return data as Record<string, unknown>
}
