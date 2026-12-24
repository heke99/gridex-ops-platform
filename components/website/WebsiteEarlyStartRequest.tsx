import React from 'react'

type Offer = { text: string; version: number; start: string } | null | undefined

/** Pass data.early_start_offer from the current legal bundle. Reset on a new version or start. */
export function WebsiteEarlyStartRequest({ offer }: { offer: Offer }) {
  if (!offer) return null
  const value = `${offer.version}:${offer.start}`
  return (
    <label>
      <input key={value} type="checkbox" name="early_start_request" value={value} /> {offer.text}
    </label>
  )
}

/** Place the result in consents.early_start_request when submitting the application. */
export function readWebsiteEarlyStartRequest(form: FormData, offer: Offer) {
  if (offer && form.getAll('early_start_request').length === 1 && form.get('early_start_request') === `${offer.version}:${offer.start}`) {
    return { requested: true, version: offer.version }
  }
}
