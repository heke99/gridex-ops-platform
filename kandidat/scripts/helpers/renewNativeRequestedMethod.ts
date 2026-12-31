import { createHash } from 'node:crypto'
import { expect } from 'vitest'
import { readContractRequestedMethodSource } from '@/lib/ediel/production/contractRequestedMethodSource'
import { registerNativeRequestedMethod } from './nativeRequestedMethod'
import { createBilateralSourceOperator } from './ediel-bilateral-customer-native-fixture'
import { nativeSql as sql, literal, type NormalSwitchStageNativeFixture } from './ediel-normal-switch-native-fixture'

export async function renewNativeRequestedMethod(
  f: NormalSwitchStageNativeFixture, method: Awaited<ReturnType<typeof readContractRequestedMethodSource>>,
) {
  const methodScope = { companyId: f.companyId, contractId: f.contractId, actorUserId: f.actorUserId, environment: 'test' as const }
  expect(await readContractRequestedMethodSource(methodScope)).toEqual(method)
  // The original declaration predates the issuer intake. Keep the historical
  // checks above, then qualify a successor against the renewed network scope.
  if(method.status!=='authorized') throw Error('native_window_prior_method_missing')
  const priorSql=`SELECT to_jsonb(d) FROM gridex_metering_method_changes.contract_request_declarations d
    WHERE company_id=${literal(f.companyId)} AND contract_id=${literal(f.contractId)} AND id=${literal(method.declarationId)} AND environment='test'`
  const priorMethod=sql<{agreement_original:string}>(priorSql)
  const pdf=Buffer.from(priorMethod.agreement_original.slice(2),'hex')
  expect(createHash('sha256').update(pdf).digest('hex')).toBe(f.documentSha256)
  expect(method).toMatchObject({requestedMethod:'Z04',sourceVersion:'1',agreementSha256:f.documentSha256})
  const keys=['metering.read','metering.write','communication.read','communication.write','customers.read','customers.write','contracts.read','contracts.write']
  const uploader=await createBilateralSourceOperator(f.companyId,keys)
  const reviewer=await createBilateralSourceOperator(f.companyId,[...keys,'ediel.source.review'])
  await registerNativeRequestedMethod(f.companyId,f.contractId,pdf,uploader,reviewer,sql,literal,method.declarationId)
  const renewed=await readContractRequestedMethodSource(methodScope)
  expect(renewed).toEqual({...method,sourceVersion:'2',declarationId:expect.any(String),sourceDigest:expect.any(String)})
  if(renewed.status!=='authorized') throw Error('native_window_new_method_missing')
  expect(renewed.declarationId).not.toBe(method.declarationId)
  expect(renewed.sourceDigest).not.toBe(method.sourceDigest)
  expect(sql(priorSql)).toEqual(priorMethod)
  expect(sql(`SELECT to_jsonb(previous_declaration_id) FROM gridex_metering_method_changes.contract_request_declarations
    WHERE company_id=${literal(f.companyId)} AND contract_id=${literal(f.contractId)} AND id=${literal(renewed.declarationId)}`)).toBe(method.declarationId)
}
