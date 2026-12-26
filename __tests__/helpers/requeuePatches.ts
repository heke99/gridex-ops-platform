// 25.26 (20270120665001) byter enstaka satser i kroppar som äldre migreringar har skrivit. Bytena läses ur
// migreringen själv, så att ett prov av den äldre kroppen kan räkna fram exakt den kropp som gäller nu.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'

export async function afterRequeuePatches(db: PGlite, target: string, body: string): Promise<string> {
  const sql = readFileSync('supabase/migrations/20270120665001_ediel_requeue_keeps_origin.sql', 'utf8')
  const patches = /FOR item IN (SELECT \* FROM \(VALUES[\s\S]*?\) AS patches\(target, before, after\)) LOOP/.exec(sql)
  if (!patches) throw new Error('requeue patches missing')
  const { rows } = await db.query<{ before: string; after: string }>(`SELECT before, after FROM (${patches[1]}) p WHERE target = $1`, [target])
  if (rows.length === 0) throw new Error(`requeue patches missing for ${target}`)
  return rows.reduce((current, { before, after }) => {
    if (current.split(before).length !== 2) throw new Error(`requeue predecessor changed: ${target}`)
    return current.replace(before, () => after)
  }, body)
}
