import { verifyCustomerSiteGridOwnerManually } from "@/app/admin/customers/[id]/actions";
import type { CustomerSiteRow, GridOwnerRow, MeteringPointRow } from "@/lib/masterdata/types";
import { hasMeteringPointIdentity } from "@/lib/customers/meteringIdentity";

const SETTLED = new Set(["grid_area_master_validated", "facility_data_requested", "facility_data_received", "facility_verified"]);

/** Sites whose grid owner nobody has chosen and the address did not settle. */
export function sitesNeedingGridOwnerChoice(sites: CustomerSiteRow[], meteringPoints: MeteringPointRow[]): CustomerSiteRow[] {
  return sites.filter((site) => {
    if (site.facility_id?.trim() || site.closed_at || site.status === "closed") return false;
    if (meteringPoints.some((point) => point.site_id === site.id && hasMeteringPointIdentity(point))) return false;
    return !site.grid_owner_id || !SETTLED.has(site.resolution_status ?? "");
  });
}

export default function GridOwnerChoiceForm({ customerId, sites, gridOwners }: { customerId: string; sites: CustomerSiteRow[]; gridOwners: GridOwnerRow[] }) {
  return sites.map((site) => {
    const suggestion = gridOwners.find((owner) => owner.id === (site.grid_owner_id ?? site.selected_grid_owner_id));
    return (
      <form key={site.id} action={verifyCustomerSiteGridOwnerManually} className="rounded-3xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
        <input type="hidden" name="customer_id" value={customerId} />
        <input type="hidden" name="customer_site_id" value={site.id} />
        <p className="font-semibold">Vilken nätägare har anläggningen?</p>
        <p className="mt-2">
          {[site.street, site.postal_code, site.city].filter(Boolean).join(", ") || site.site_name}. När nätägaren är vald skickas begäran om
          anläggnings-ID med kundens fullmakt automatiskt.
        </p>
        {suggestion ? <p className="mt-2">Registrerad uppgift som ingen har bekräftat: {suggestion.name}.</p> : null}
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="grid gap-1">
            <span>Nätägare</span>
            <select name="grid_owner_id" required defaultValue="" className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-slate-900">
              <option value="">Välj nätägare</option>
              {gridOwners.map((owner) => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
            </select>
          </label>
          <button type="submit" className="h-11 rounded-2xl bg-emerald-700 px-4 font-bold text-white hover:bg-emerald-800">Spara nätägare</button>
        </div>
      </form>
    );
  });
}
