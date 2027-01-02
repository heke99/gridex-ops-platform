import { readGridOwnerAddresses } from '@/lib/actor-registry/gridOwnerAddresses'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import GridOwnerAddressForm from './GridOwnerAddressForm'

/** Shown to the platform's super administrators. The database checks the person again. */
export default async function GridOwnerAddressPanel({ actorUserId }: { actorUserId: string }) {
  const view = await readGridOwnerAddresses(actorUserId, null).catch(() => null)
  return <section id="natagarens-uppgifter" className="space-y-4 rounded-3xl border p-6 text-sm" aria-labelledby="owner-address">
    <h2 id="owner-address" className="text-lg font-semibold">Ändra en nätägares adress</h2>
    <p>Ändringen gäller alla bolag från datumet du väljer, även bolag som läggs till senare. Det som redan är skickat ändras inte.</p>
    {view ? <GridOwnerAddressForm initial={view} today={currentStockholmCalendarDate()} />
      : <p role="alert">Nätägarnas uppgifter kunde inte läsas. Ladda om sidan.</p>}
  </section>
}
