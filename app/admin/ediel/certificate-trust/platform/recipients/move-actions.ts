'use server'

import { revalidatePath } from 'next/cache'
import { moveCertificateRoute } from '@/lib/ediel/security/certificateRouteMoves'

export type MoveState = { ok: boolean; message: string } | null

/** Superadministratören prövas i moveCertificateRoute och igen i databasen. */
export async function moveRouteAction(_previous: MoveState, input: { receiverEdielId: string; key: string }): Promise<MoveState> {
  try {
    await moveCertificateRoute({ receiverEdielId: input?.receiverEdielId, key: input?.key })
  } catch {
    return { ok: false, message: 'Kopplingen flyttades inte. Uppgifterna kan ha ändrats. Ladda om sidan och granska igen.' }
  }
  revalidatePath('/admin/ediel/certificate-trust/platform/recipients')
  return { ok: true, message: 'Kopplingen är flyttad och kvittot är sparat. Kör nu certifikatkontrollen.' }
}
