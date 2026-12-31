'use server'

import { revalidatePath } from 'next/cache'
import { fetchIssuerLists, type IssuerListFetch } from '@/lib/ediel/security/crl/issuerLists'

export type ListFetchState = { results: IssuerListFetch[] | null; error: string | null }

/** Superadministratören prövas i fetchIssuerLists och igen i databasen. */
export async function fetchListsAction(): Promise<ListFetchState> {
  try {
    const results = await fetchIssuerLists()
    revalidatePath('/admin/ediel/certificate-trust/platform/recipients')
    return { results, error: null }
  } catch {
    return { results: null, error: 'Hämtningen kunde inte startas. Kontrollera att du är superadministratör och prova igen.' }
  }
}
