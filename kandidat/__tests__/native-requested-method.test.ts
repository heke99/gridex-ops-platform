import { expect, it } from 'vitest'
import { registerNativeRequestedMethod } from '../scripts/helpers/nativeRequestedMethod'
import { A, B, approvedBrp, call, createRegisteredSupplyDatabase } from './helpers/registeredSupplyBasisFixture'

it('binds the synthetic issuer to a single actual method declaration on the signed contract', async () => {
  const db = await createRegisteredSupplyDatabase(false)
  const operator = (id: string) => ({ id, client: { rpc: (name: string, args: Record<string, unknown>) => call(db, { user: id }, name, args) } })
  try {
    await db.exec('BEGIN')
    const scope = (user: string) => call(db, { user }, 'ediel_contract_intake_scope_v1', {
      p_company_id: A.company, p_actor_user_id: user, p_contract_id: A.contract,
      p_environment: 'test', p_kind: 'contract_requested_method',
    })
    expect((await scope(A.registrar)).error?.message).toBe('contract_intake_current_company_network_source_required')
    await approvedBrp(db, A)
    expect((await scope(B.registrar)).error?.code).toBe('42501')
    const register = (previous?: string) => registerNativeRequestedMethod(A.company, A.contract, A.agreement, operator(A.registrar), operator(A.reviewer),
      async statement => {
        const result = await db.exec(statement)
        return (result.at(-1)!.rows[0] as { issued_at: string }).issued_at
      }, value => "'" + String(value).replaceAll("'", "''") + "'", previous)
    await register()
    const rows = await db.query(`SELECT company_id, contract_id, requested_method, approved_by, environment
      FROM gridex_metering_method_changes.contract_request_declarations WHERE company_id IN ($1,$2)`, [A.company, B.company])
    expect(rows.rows).toEqual([{ company_id: A.company, contract_id: A.contract, requested_method: 'Z04',
      approved_by: A.reviewer, environment: 'test' }])
    const current = async () => {
      const result = await call(db, 'service_role', 'ediel_contract_metering_request_source_v1', {
        p_company_id: A.company, p_contract_id: A.contract, p_actor_user_id: A.registrar, p_environment: 'test',
      })
      expect(result.error).toBeNull()
      return result.data!
    }
    const original = await current()
    expect(original).toMatchObject({ status: 'authorized', sourceVersion: '1', declarationId: expect.any(String) })
    await register(String(original.declarationId))
    const next = await current()
    expect(next).toEqual({ ...original, sourceVersion: '2', declarationId: expect.any(String), sourceDigest: expect.any(String) })
    expect(next.declarationId).not.toBe(original.declarationId)
    expect(next.sourceDigest).not.toBe(original.sourceDigest)
    const chain = await db.query(`SELECT company_id, id, previous_declaration_id FROM gridex_metering_method_changes.contract_request_declarations
      WHERE company_id IN ($1,$2) ORDER BY source_version`, [A.company, B.company])
    expect(chain.rows).toEqual([
      { company_id: A.company, id: original.declarationId, previous_declaration_id: null },
      { company_id: A.company, id: next.declarationId, previous_declaration_id: original.declarationId },
    ])
  } finally { await db.exec('ROLLBACK'); await db.close() }
}, 120_000)
