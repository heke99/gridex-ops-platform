/** Fullmakt via signeringslänk kräver en privatperson. För företag och föreningar måste firmatecknaren kontrolleras. */
export const ORGANIZATION_POA_SIGNING_MESSAGE =
  'Avtalet kräver fullmakt, och en fullmakt för företag eller förening kan inte lämnas via signeringslänken. Låt en behörig firmatecknare skriva under avtalet och fullmakten, och lägg in det signerade avtalet på kundkortet.'

export const isOrganizationCustomer = (type: string | null | undefined) => (type ?? 'private') !== 'private'

export const INCOMPLETE_DRAFT_SIGNING_MESSAGE =
  'Avtalsutkastet är äldre och saknar uppgift om vilka villkor som gäller. Skapa ett nytt avtal från en aktuell avtalsmall och skicka det för signering.'
