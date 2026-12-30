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
    await registerNativeRequestedMethod(A.company, A.contract, A.agreement, operator(A.registrar), operator(A.reviewer),
      async statement => {
        const result = await db.exec(statement)
        return (result.at(-1)!.rows[0] as { issued_at: string }).issued_at
      }, value => "'" + String(value).replaceAll("'", "''") + "'")
    const rows = await db.query(`SELECT company_id, contract_id, requested_method, approved_by, environment
      FROM gridex_metering_method_changes.contract_request_declarations WHERE company_id IN ($1,$2)`, [A.company, B.company])
    expect(rows.rows).toEqual([{ company_id: A.company, contract_id: A.contract, requested_method: 'Z04',
      approved_by: A.reviewer, environment: 'test' }])
  } finally { await db.exec('ROLLBACK'); await db.close() }
}, 120_000)
