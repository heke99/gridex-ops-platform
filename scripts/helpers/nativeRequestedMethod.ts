import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { expect } from 'vitest'

type Operator = {
  id: string
  client: { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> }
}
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

/** Only the test issuer is synthetic. Scope, archiving, independent review and
 * the resulting contract declaration go through the ordinary authenticated API. */
export async function registerNativeRequestedMethod(
  companyId: string, contractId: string, agreement: Buffer, uploader: Operator, reviewer: Operator,
  sql: (statement: string) => string | Promise<string>, literal: (value: unknown) => string,
  previousDeclarationId: string | null = null,
) {
  expect(uploader.id).not.toBe(reviewer.id)
  const kind = 'contract_requested_method'
  const scope = { p_company_id: companyId, p_actor_user_id: uploader.id,
    p_contract_id: contractId, p_environment: 'test', p_kind: kind }
  const lookup = await uploader.client.rpc('ediel_contract_intake_scope_v1', scope)
  expect(lookup.error).toBeNull()
  const nativeScope = lookup.data as { legalActorId: string }
  expect(nativeScope.legalActorId).toBeTruthy()

  const key = randomUUID(), representation = randomUUID(), signingKey = randomBytes(32)
  const legal = 'Synthetic method issuer', rep = 'Synthetic method representation'
  const issuedAt = await sql(`
    INSERT INTO gridex_contract_source_intake.issuer_keys
      (id,company_id,environment,issuer_code,legal_authority_reference,legal_authority_source_hash,signing_key,valid_from,valid_to)
    VALUES (${literal(key)},${literal(companyId)},'test','SYNTHETIC',${literal(legal)},${literal(digest(legal))},
      decode(${literal(signingKey.toString('hex'))},'hex'),clock_timestamp(),clock_timestamp()+interval '1 day');
    INSERT INTO gridex_contract_source_intake.representations
      (id,company_id,environment,issuer_key_id,legal_actor_id,kind,legal_representation_reference,legal_authority_source_hash,valid_from,valid_to)
    VALUES (${literal(representation)},${literal(companyId)},'test',${literal(key)},${literal(nativeScope.legalActorId)},
      ${literal(kind)},${literal(rep)},${literal(digest(rep))},clock_timestamp(),clock_timestamp()+interval '1 day');
    SELECT to_jsonb(clock_timestamp()) AS issued_at;`)
  const bytes = Buffer.from(JSON.stringify({
    format: 'ediel_contract_original_source_v1', purpose: 'signed_contract_requested_metering_method',
    issuerCode: 'SYNTHETIC', legalAuthorityReference: legal, representationReference: rep,
    receiptId: randomUUID(), issuedAt, expiresAt: new Date(Date.parse(issuedAt) + 3600000).toISOString(),
    nativeScope, agreementHash: digest(agreement),
    claims: { sourceReference: 'SYNTHETIC-native-method-' + contractId, sourceVersion: previousDeclarationId ? '2' : '1',
      previousDeclarationId, requestedMethod: 'Z04' },
  }))
  const archived = await uploader.client.rpc('ediel_archive_contract_original_source_v1', {
    ...scope, p_submission: { agreementBase64: agreement.toString('base64'), sourceBase64: bytes.toString('base64'),
      issuerKeyId: key, representationId: representation, signatureHex: createHmac('sha256', signingKey).update(bytes).digest('hex') },
  })
  expect(archived.error).toBeNull()
  expect(archived.data).toMatchObject({ status: 'archived', agreementHash: digest(agreement), sourceHash: digest(bytes) })
  const { artifactId, agreementHash, sourceHash, claimsHash } = archived.data as Record<string, string>
  const artifact = { p_company_id: companyId, p_artifact_id: artifactId }
  const review = await reviewer.client.rpc('ediel_review_contract_original_source_v1', {
    ...artifact, p_actor_user_id: reviewer.id,
    p_review: { agreementHash, sourceHash, claimsHash, decision: 'approve', reason: 'Synthetic independent method review' },
  })
  expect(review.error).toBeNull()
  expect(review.data).toMatchObject({ status: 'authorized', sourceId: expect.any(String) })
  const read = await uploader.client.rpc('ediel_read_contract_original_source_v1', { ...artifact, p_actor_user_id: uploader.id })
  expect(read.error).toBeNull()
  expect(read.data).toMatchObject({ artifactId, agreementHash, sourceHash, claimsHash, kind,
    sourceId: (review.data as { sourceId: string }).sourceId, status: 'authorized', contractId, environment: 'test', missing: [] })
}
