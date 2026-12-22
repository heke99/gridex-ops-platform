"use client";

import { useEffect, useId, useRef, useState, useTransition, type FormEvent } from "react";
import { saveContractDocumentSettingsAction } from "@/app/admin/company-settings/avtalsmallar/actions";
import {
  CONTRACT_DOCUMENT_COMPANY_SETTINGS,
  EDITABLE_CONTRACT_DOCUMENT_COMPANY_SETTINGS,
  type ContractDocumentCompanySettingDefinition,
  type ContractDocumentCompanySettingKey,
  type ContractDocumentCompanySettings,
} from "@/lib/contract-template-editor/companySettingsRules";

export type ContractDocumentSettingUseView = { key: string; label: string; status: "published" | "draft"; current: boolean };

export type ContractDocumentSettingsFormProps = {
  canEdit: boolean;
  readOnlyReason: string | null;
  initialValues: ContractDocumentCompanySettings;
  /** The company's templates whose published version or draft prints each setting. */
  uses: Record<ContractDocumentCompanySettingKey, ContractDocumentSettingUseView[]>;
  /** The templates that may print each setting, as one Swedish phrase. */
  applicability: Record<ContractDocumentCompanySettingKey, string>;
  companySettingsHref: string;
};

type FieldErrors = Partial<Record<ContractDocumentCompanySettingKey, string>>;

type EditableKey = Exclude<ContractDocumentCompanySettingKey, "paymentMethod">;
const EDITABLE = EDITABLE_CONTRACT_DOCUMENT_COMPANY_SETTINGS as readonly (ContractDocumentCompanySettingDefinition & { key: EditableKey })[];
const DERIVED = CONTRACT_DOCUMENT_COMPANY_SETTINGS.filter((setting) => setting.derivedFrom);

const asInput = (values: ContractDocumentCompanySettings): Record<EditableKey, string> => ({
  withdrawalInfoUrl: values.withdrawalInfoUrl ?? "",
  districtCourt: values.districtCourt ?? "",
});

function usesText(uses: ContractDocumentSettingUseView[]): string {
  if (!uses.length) return "Ingen av bolagets mallar använder fältet ännu.";
  return uses.map((use) => `${use.label} (${use.status === "published" ? "publicerad" : "utkast"}${use.current ? ", den här mallen" : ""})`).join(", ");
}

/**
 * The company settings the contract templates print. The company's owner edits
 * them; everyone else sees the values read-only.
 */
export default function ContractDocumentSettingsForm(props: ContractDocumentSettingsFormProps) {
  const ids = useId();
  const [values, setValues] = useState(() => asInput(props.initialValues));
  const [saved, setSaved] = useState(() => asInput(props.initialValues));
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [saving, startSaving] = useTransition();
  const inputRefs = useRef<Partial<Record<ContractDocumentCompanySettingKey, HTMLInputElement | null>>>({});
  const dirty = props.canEdit && EDITABLE.some((setting) => values[setting.key] !== saved[setting.key]);

  // Warn before leaving the page with unsaved settings.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!props.canEdit || saving) return;
    const submitted = values;
    setMessage(null);
    startSaving(async () => {
      const result = await saveContractDocumentSettingsAction(submitted);
      if (!result.ok) {
        setFieldErrors(result.fieldErrors);
        setMessage({ tone: "error", text: result.message });
        const first = EDITABLE.find((setting) => result.fieldErrors[setting.key]);
        if (first) inputRefs.current[first.key]?.focus();
        return;
      }
      const next = asInput(result.values);
      setValues(next);
      setSaved(next);
      setFieldErrors({});
      setMessage({ tone: "ok", text: result.message });
    });
  }

  return (
    <section aria-labelledby={`${ids}-heading`} className="rounded-2xl border border-slate-200 bg-white p-4" id="avtalsinstallningar"
      data-testid="contract-document-settings">
      <h2 id={`${ids}-heading`} className="text-lg font-semibold text-slate-950">Avtalsinställningar</h2>
      <p className="mt-1 text-sm text-slate-700">
        Uppgifter som gäller alla bolagets avtal och skrivs in i mallarna där fältet finns. Ett tomt fält visas inte i avtalen.
      </p>
      <p className="mt-1 text-sm text-slate-700" data-testid="contract-document-settings-phone">
        Bolagets telefonnummer och webbplats är obligatoriska i avtalen. Du fyller i dem under{" "}
        <a href={props.companySettingsHref} className="font-semibold text-emerald-800 underline">bolagsinställningarna</a>{" "}
        (fälten Telefon och Webbplats). Saknas de kan avtalen inte skickas.
      </p>
      {!props.canEdit && props.readOnlyReason ? (
        <p className="mt-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700" data-testid="contract-document-settings-read-only">
          {props.readOnlyReason}
        </p>
      ) : null}

      {props.canEdit ? (
        <form onSubmit={save} noValidate className="mt-3 grid gap-4" aria-describedby={message?.tone === "error" ? `${ids}-message` : undefined}>
          {EDITABLE.map((setting) => {
            const inputId = `${ids}-${setting.key}`;
            const error = fieldErrors[setting.key];
            const describedBy = [`${inputId}-hint`, `${inputId}-uses`, error ? `${inputId}-error` : null].filter(Boolean).join(" ");
            return (
              <div key={setting.key} className="grid gap-1 text-sm" data-setting={setting.key}>
                <label htmlFor={inputId} className="font-medium text-slate-800">{setting.label}</label>
                <input
                  id={inputId}
                  ref={(element) => { inputRefs.current[setting.key] = element; }}
                  name={setting.key}
                  type={setting.inputType}
                  inputMode={setting.inputType === "url" ? "url" : undefined}
                  value={values[setting.key]}
                  maxLength={setting.maxLength}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={`t.ex. ${setting.example}…`}
                  onChange={(event) => setValues({ ...values, [setting.key]: event.target.value })}
                  aria-describedby={describedBy}
                  aria-invalid={error ? true : undefined}
                  className="rounded-xl border border-slate-300 px-3 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700 aria-[invalid=true]:border-rose-500"
                />
                <p id={`${inputId}-hint`} className="text-xs text-slate-600">{setting.hint} Fält i mallen: <code translate="no">{`{{${setting.field}}}`}</code>.</p>
                <p id={`${inputId}-uses`} className="text-xs text-slate-600">
                  Används i: {usesText(props.uses[setting.key])} Kan användas i {props.applicability[setting.key]}.
                </p>
                {error ? <p id={`${inputId}-error`} className="text-xs font-semibold text-rose-800">{error}</p> : null}
              </div>
            );
          })}
          {DERIVED.map((setting) => (
            <div key={setting.key} className="grid gap-1 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm" data-setting={setting.key}>
              <p className="font-medium text-slate-800">{setting.label}</p>
              <p className="text-slate-900">{props.initialValues[setting.key] ?? "Bolaget har inte valt betalsätt ännu."}</p>
              <p className="text-xs text-slate-600">
                {setting.hint} Fält i mallen: <code translate="no">{`{{${setting.field}}}`}</code>. Används i: {usesText(props.uses[setting.key])}
              </p>
              <a href={setting.derivedFrom!.href} className="text-xs font-semibold text-emerald-800 underline">{setting.derivedFrom!.linkLabel}</a>
            </div>
          ))}
          <div aria-live="polite">
            {message ? (
              <p id={`${ids}-message`} role={message.tone === "error" ? "alert" : "status"}
                className={`rounded-2xl border p-3 text-sm ${message.tone === "error" ? "border-rose-200 bg-rose-50 text-rose-900" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>
                {message.text}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={saving}
              className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50">
              {saving ? "Sparar…" : "Spara avtalsinställningar"}
            </button>
            {dirty ? <span className="text-xs text-slate-600">Osparade ändringar</span> : null}
          </div>
        </form>
      ) : (
        <dl className="mt-3 grid gap-3 text-sm">
          {CONTRACT_DOCUMENT_COMPANY_SETTINGS.map((setting) => (
            <div key={setting.key} data-setting={setting.key}>
              <dt className="font-medium text-slate-800">{setting.label}</dt>
              <dd className="text-slate-900">{props.initialValues[setting.key] ?? <span className="text-slate-600">Inte angiven</span>}</dd>
              <dd className="text-xs text-slate-600">
                Fält i mallen: <code translate="no">{`{{${setting.field}}}`}</code>. Används i: {usesText(props.uses[setting.key])} Kan användas i {props.applicability[setting.key]}.
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
