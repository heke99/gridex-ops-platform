/** Fullmakt via signeringslänk kräver en privatperson. För företag och föreningar måste firmatecknaren kontrolleras. */
export const ORGANIZATION_POA_SIGNING_MESSAGE =
  'Avtalet kräver fullmakt, och en fullmakt för företag eller förening kan inte lämnas via signeringslänken. Låt en behörig firmatecknare skriva under avtalet och fullmakten, och lägg in det signerade avtalet på kundkortet.'

export const isOrganizationCustomer = (type: string | null | undefined) => (type ?? 'private') !== 'private'
