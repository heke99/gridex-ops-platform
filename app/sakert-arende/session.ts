import { cookies } from 'next/headers'
import { isLinkOf, SECURE_SESSION_SECONDS } from '@/lib/grid-owners/secureCase'
import { SECURE_CASE_PATH } from '@/lib/grid-owners/secureLink'

const PREFIX = 'arende_'
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
// Skript på sidan når inte kakan, den följer aldrig med från en annan webbplats och skickas bara till den här sidan.
// Varje ärende har en egen kaka, så två öppna ärenden blandas inte ihop.
export async function keepSession(link: string, session: string): Promise<void> {
  (await cookies()).set(PREFIX + link, session, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: SECURE_CASE_PATH, maxAge: SECURE_SESSION_SECONDS })
}
/** Ärendets id efter första öppningen, eller det hemliga id:t när samma person klickar på länken i mejlet igen. */
export async function findSession(reference: string): Promise<{ link: string; session: string } | null> {
  const jar = await cookies()
  const open = jar.getAll().filter(item => item.name.startsWith(PREFIX)).map(item => ({ link: item.name.slice(PREFIX.length), session: item.value }))
    .filter(item => UUID.test(item.link) && item.session)
  return open.find(item => UUID.test(reference) ? item.link === reference : isLinkOf(reference, item.link)) ?? null
}
export async function dropSession(link: string): Promise<void> {
  (await cookies()).set(PREFIX + link, '', { httpOnly: true, sameSite: 'strict', path: SECURE_CASE_PATH, maxAge: 0 })
}
