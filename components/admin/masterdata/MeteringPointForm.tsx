"use client";

import { MeteringPointIdInput } from '@/components/metering/MeteringPointIdInput'
import Link from "next/link";
import { useFormStatus } from "react-dom";
import type {
  CustomerSiteRow,
  GridOwnerRow,
  MeteringPointRow,
  PriceAreaRow,
} from "@/lib/masterdata/types";
import { saveMeteringPointAction } from "@/app/admin/customers/[id]/actions";

type MeteringPointFormProps = {
  customerId: string;
  sites: CustomerSiteRow[];
  gridOwners: GridOwnerRow[];
  priceAreas: PriceAreaRow[];
  meteringPoint?: MeteringPointRow | null;
  cancelHref?: string;
};

function SubmitButton({ isEditing }: { isEditing: boolean }) {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      className="inline-flex items-center justify-center rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 "
    >
      {pending ? "Sparar..." : isEditing ? "Spara ändringar" : "Spara mätpunkt"}
    </button>
  );
}

function Input({
  name,
  label,
  defaultValue,
  type = "text",
  required = false,
}: {
  name: string;
  label: string;
  defaultValue?: string | null;
  type?: string;
  required?: boolean;
}) {
  return (
    <label className="grid gap-2">
      <span className="text-sm font-medium text-slate-700 ">{label}</span>
      <input
        name={name}
        type={type}
        defaultValue={defaultValue ?? ""}
        required={required}
        className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-slate-400 "
      />
    </label>
  );
}

export default function MeteringPointForm({
  customerId,
  sites,
  gridOwners,
  priceAreas,
  meteringPoint,
  cancelHref,
}: MeteringPointFormProps) {
  const isEditing = Boolean(meteringPoint);

  return (
    <form
      action={saveMeteringPointAction}
      className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm "
    >
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 ">
            {isEditing ? "Redigera mätpunkt" : "Ny mätpunkt"}
          </h2>
          <p className="mt-1 text-sm text-slate-700 ">
            Koppla mätpunkt till anläggning. Mätpunkts-ID krävs för att spara
            mätpunkten; Ediel blockeras tills nätägare och övriga nödvändiga
            ID:n finns.
          </p>
        </div>

        {isEditing && cancelHref ? (
          <Link
            href={cancelHref}
            className="inline-flex items-center rounded-2xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 "
          >
            Avbryt redigering
          </Link>
        ) : null}
      </div>

      <input type="hidden" name="id" value={meteringPoint?.id ?? ""} />
      <input type="hidden" name="customer_id" value={customerId} />

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-2 md:col-span-2">
          <span className="text-sm font-medium text-slate-700 ">
            Anläggning
          </span>
          <select
            name="site_id"
            defaultValue={meteringPoint?.site_id ?? ""}
            className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-slate-400 "
          >
            <option value="">Välj anläggning</option>
            {sites.map((site) => (
              <option key={site.id} value={site.id}>
                {site.site_name}
              </option>
            ))}
          </select>
        </label>

        <label className="grid gap-2">
          <span className="text-sm font-medium text-slate-700 ">Mätpunkts-ID</span>
          <MeteringPointIdInput
            name="meter_point_id"
            defaultValue={meteringPoint?.meter_point_id ?? ""}
            savedValue={meteringPoint?.meter_point_id}
            required
            className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-slate-400 "
          />
        </label>

        <Input
          name="site_facility_id"
          label="Anläggnings-ID på mätpunkt (valfritt vid kundintag)"
          defaultValue={meteringPoint?.site_facility_id}
        />

        <Input
          name="ediel_reference"
          label="EDIEL-referens"
          defaultValue={meteringPoint?.ediel_reference}
        />

        <label className="grid gap-2">
          <span className="text-sm font-medium text-slate-700 ">Status</span>
          <select
            name="status"
            defaultValue={meteringPoint?.status ?? "draft"}
            className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-slate-400 "
          >
            <option value="draft">Utkast</option>
            <option value="active">Aktiv</option>
            <option value="pending_validation">Väntar på kontroll</option>
            <option value="inactive">Inaktiv</option>
            <option value="closed">Stängd</option>
          </select>
        </label>

        <label className="grid gap-2">
          <span className="text-sm font-medium text-slate-700 ">Mättyp</span>
          <select
            name="measurement_type"
            defaultValue={meteringPoint?.measurement_type ?? "consumption"}
            className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-slate-400 "
          >
            <option value="consumption">Förbrukning</option>
            <option value="production">Produktion</option>
            <option value="mixed">Mixed</option>
          </select>
        </label>

        <label className="grid gap-2">
          <span className="text-sm font-medium text-slate-700 ">
            Läsfrekvens
          </span>
          <select
            name="reading_frequency"
            defaultValue={meteringPoint?.reading_frequency ?? "hourly"}
            className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-slate-400 "
          >
            <option value="hourly">Timvis</option>
            <option value="daily">Daglig</option>
            <option value="monthly">Månadsvis</option>
            <option value="manual">Manuell</option>
          </select>
        </label>

        <label className="grid gap-2 md:col-span-2">
          <span className="text-sm font-medium text-slate-700 ">
            Mätmetod
          </span>
          <select
            name="ediel_metering_method"
            defaultValue=""
            className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-slate-400 "
          >
            <option value="">Behåll befintligt värde i pågående ärende</option>
            <option value="Z01">Månad eller år</option>
            <option value="Z02">Per timme, äldre val</option>
            <option value="Z03">Nätägaren avgör</option>
            <option value="Z04">Per kvart</option>
          </select>
          <p className="text-xs leading-5 text-slate-700 ">
            Valet används i öppna byten för den här anläggningen. Gör om anmälan efter att du har sparat.
          </p>
        </label>

        <label className="grid gap-2">
          <span className="text-sm font-medium text-slate-700 ">Nätägare</span>
          <select
            name="grid_owner_id"
            defaultValue={meteringPoint?.grid_owner_id ?? ""}
            className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-slate-400 "
          >
            <option value="">Saknar vald nätägare</option>
            {gridOwners.filter((owner) => owner.is_active || owner.id === meteringPoint?.grid_owner_id).map((owner) => (
              <option key={owner.id} value={owner.id}>
                {owner.name}
              </option>
            ))}
          </select>
          <p className="text-xs leading-5 text-slate-700">
            Elbolaget väljer nätägare manuellt. Systemet söker eller gissar inte
            nätägare från postnummer/adress.
          </p>
        </label>

        <label className="grid gap-2">
          <span className="text-sm font-medium text-slate-700 ">Elområde</span>
          <select
            name="price_area_code"
            defaultValue={meteringPoint?.price_area_code ?? ""}
            className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-slate-400 "
          >
            <option value="">Välj elområde</option>
            {priceAreas.map((area) => (
              <option key={area.code} value={area.code}>
                {area.code} — {area.name}
              </option>
            ))}
          </select>
        </label>

        <Input
          name="start_date"
          label="Startdatum"
          type="date"
          defaultValue={meteringPoint?.start_date}
        />

        <Input
          name="end_date"
          label="Slutdatum"
          type="date"
          defaultValue={meteringPoint?.end_date}
        />

        <label className="md:col-span-2 flex items-center gap-3 rounded-2xl border border-slate-200 px-4 py-3 text-sm text-slate-700 ">
          <input
            type="checkbox"
            name="is_settlement_relevant"
            defaultChecked={meteringPoint?.is_settlement_relevant ?? true}
            className="h-4 w-4 rounded border-slate-300"
          />
          Avräkningsrelevant mätpunkt
        </label>
      </div>

      <div className="mt-6 flex items-center justify-end">
        <SubmitButton isEditing={isEditing} />
      </div>
    </form>
  );
}
