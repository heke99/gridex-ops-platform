// Databastråden: kundresans databas och plattformens HTTP-ytor i en egen tråd, så att de
// befintliga synkrona SQL-hjälparna (psql i den riktiga stacken) kan användas oförändrade.
import { parentPort, workerData } from 'node:worker_threads'
import { setJourneyClock } from './klocka.mjs'
import { openJourneyDatabase } from './databas.ts'
import { createJourneyPlatform } from './plattform.ts'

const db = await openJourneyDatabase()
setJourneyClock(workerData.now)
const platform = createJourneyPlatform(db, workerData.keys)

const JSON_TYPES = new Set([114, 3802])
/** Som psql -XAtq: skriver värdena rad för rad; json skrivs som json. */
async function psql(sql, role) {
  const results = await db.exec(`set session authorization ${role}; set search_path to "$user", public, extensions;\n${sql}\n;reset session authorization; set search_path to "$user", public, extensions;`)
    .catch(async (error) => { await db.exec('rollback; reset session authorization; set search_path to "$user", public, extensions;'); throw error })
  const lines = []
  for (const result of results) for (const row of result.rows ?? []) {
    lines.push(result.fields.map((field) => {
      const value = row[field.name]
      if (value === null || value === undefined) return ''
      if (JSON_TYPES.has(field.dataTypeID)) return JSON.stringify(value)
      return value instanceof Date ? value.toISOString() : typeof value === 'boolean' ? value ? 't' : 'f' : String(value)
    }).join('|'))
  }
  return lines.join('\n')
}

const actions = {
  clock: (now) => setJourneyClock(now),
  http: async ({ url, method, headers, body }) => {
    const response = await platform.handle(new Request(url, { method, headers, body: body ?? undefined }))
    return { status: response.status, headers: [...response.headers], body: response.body ? await response.arrayBuffer() : null }
  },
  signIn: (userId) => platform.signIn(userId),
  failures: () => platform.failures.splice(0),
  query: async ({ sql, params }) => (await db.query(sql, params)).rows,
  psql: ({ sql, role }) => psql(sql, role ?? 'postgres'),
}

parentPort.on('message', async ({ id, action, input, port, signal }) => {
  let answer
  try { answer = { id, value: await actions[action](input) } } catch (error) {
    answer = { id, error: { message: error.message, code: error.code, detail: error.detail, where: error.where, hint: error.hint } }
  }
  if (port) { port.postMessage(answer); Atomics.store(signal, 0, 1); Atomics.notify(signal, 0) } else parentPort.postMessage(answer)
})
parentPort.postMessage({ id: 0 })
