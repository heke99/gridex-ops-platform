'use server'

// Ångerfunktionen utan inloggning (lag 2005:59 2 kap. 10 a §): det uttryckliga
// bekräftandet i ett eget steg.
import { redirect } from 'next/navigation'
import { submitSigningPageWithdrawal } from '@/lib/customer-legal/signingPageWithdrawal'
import { withdrawalPagePath, withdrawalTokenHash } from '@/lib/customer-legal/withdrawalLinks'

export async function confirmWithdrawalAction(formData: FormData): Promise<void> {
  const value = formData.get('token')
  const token = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!withdrawalTokenHash(token)) redirect('/sign/anger/ogiltig')
  if (formData.get('confirm') !== 'ja') redirect(`${withdrawalPagePath(token)}?steg=bekrafta&utfall=bekrafta`)
  // The page reads the stored withdrawal; the outcome in the link proves nothing.
  redirect(`${withdrawalPagePath(token)}?utfall=${await submitSigningPageWithdrawal(token)}`)
}
