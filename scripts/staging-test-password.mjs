import { randomBytes } from 'node:crypto'

const expectedUrl = 'https://pqzxwhesganzwyhfmswt.supabase.co'
const operatorId = 'c3fc3fbe-dcd5-4d5d-8e25-5aa225965b94'
const expectedEmail = 'gridex-billing-e2e-46429089251@example.invalid'
const { NEXT_PUBLIC_SUPABASE_URL: stageUrl, SUPABASE_SERVICE_ROLE_KEY: serviceKey } = process.env

async function request(path, options = {}) {
  const response = await fetch(expectedUrl + path, {
    method: options.method ?? 'GET',
    headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json' },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error('Staging credential request failed with HTTP ' + response.status)
  return response.json()
}

export async function rotateStagingTestPassword() {
  if (stageUrl !== expectedUrl || !serviceKey) throw new Error('Expected protected staging configuration')
  const authPath = '/auth/v1/admin/users/' + operatorId
  const user = await request(authPath)
  if (user.id !== operatorId || user.email !== expectedEmail) throw new Error('Staging test account identity did not match')
  const memberships = await request('/rest/v1/company_memberships?select=company_id,role_key&is_active=eq.true&status=eq.active&user_id=eq.' + operatorId)
  if (memberships.length !== 1 || memberships[0].role_key !== 'company_admin') {
    throw new Error('Expected one scoped test membership')
  }
  const companies = await request('/rest/v1/companies?select=id&id=eq.' + memberships[0].company_id +
    '&operating_environment=eq.test&default_environment=eq.test&live_ediel_enabled=eq.false')
  if (companies.length !== 1) throw new Error('Expected a TEST-only company with live Ediel disabled')
  const password = randomBytes(32).toString('base64url')
  const updated = await request(authPath, { method: 'PUT', body: { password } })
  if (updated.id !== operatorId || updated.email !== expectedEmail) throw new Error('Staging password rotation was not confirmed')
  return password
}
