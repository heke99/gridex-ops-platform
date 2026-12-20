import type { ContractDocumentCustomerKind, ContractDocumentProductKey } from "@/lib/contract-documents/registry";
import {
  contractTemplateCheckboxHelp,
  contractTemplateConditionHelp,
  contractTemplateFieldHelp,
} from "@/lib/contract-template-editor/help";

const SUMMARY = "cursor-pointer text-base font-semibold text-slate-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700";
const TABLE = "mt-2 min-w-full text-left text-xs text-slate-800";
const HEAD = "border-b border-slate-200 py-1 pr-3 font-semibold";
const CELL = "border-b border-slate-100 py-1 pr-3 align-top";

/**
 * The fields, conditions and checkboxes a template may use, from the one
 * registry the validation uses. Rows that do not apply to the product and
 * customer kind being edited are marked, not hidden.
 */
export default function ContractTemplateHelp({ productKey, customerKind, productLabel, kindLabel }: {
  productKey: ContractDocumentProductKey;
  customerKind: ContractDocumentCustomerKind;
  productLabel: string;
  kindLabel: string;
}) {
  const fields = contractTemplateFieldHelp(productKey, customerKind);
  const conditions = contractTemplateConditionHelp();
  const checkboxes = contractTemplateCheckboxHelp(productKey, customerKind);
  const scope = `${productLabel} för ${kindLabel.toLowerCase()}`;

  return (
    <section aria-labelledby="mallhjalp-rubrik" className="rounded-2xl border border-slate-200 bg-white p-4">
      <h2 id="mallhjalp-rubrik" className="text-lg font-semibold text-slate-950">Hjälp: fält, villkor och kryssrutor</h2>
      <div className="mt-2 space-y-1 text-sm text-slate-700">
        <p>
          Rubriker skrivs med <code translate="no">#</code>, <code translate="no">##</code> och <code translate="no">###</code>. Stycken skiljs åt av en tom rad. <code translate="no">**fet text**</code> blir fet,
          rader som börjar med <code translate="no">- </code> blir punktlistor och <code translate="no">| Etikett | värde |</code> blir tabellrader
          (<code translate="no">|| Rubrik | Rubrik ||</code> för tabellens rubrikrad).
        </p>
        <p>
          <code translate="no">[[underskrift:kund]]</code> är kundens underskriftsblock och <code translate="no">[[underskrift:bolag]]</code> bolagets utfärdande (namn och tid, ingen
          person). Ett fält som kan sakna värde får bara stå inom sitt villkor, så att en tom uppgift aldrig skrivs ut.
        </p>
      </div>

      <details className="mt-3" open>
        <summary className={SUMMARY}>Fält ({fields.filter((field) => field.applies).length} gäller {scope})</summary>
        <div className="mt-2 overflow-x-auto">
          <table className={TABLE}>
            <caption className="sr-only">Fält som kan användas i avtalsmallen</caption>
            <thead>
              <tr>
                <th scope="col" className={HEAD}>Fält</th>
                <th scope="col" className={HEAD}>Betydelse</th>
                <th scope="col" className={HEAD}>Typ</th>
                <th scope="col" className={HEAD}>Produkter</th>
                <th scope="col" className={HEAD}>Kundslag</th>
                <th scope="col" className={HEAD}>I den här mallen</th>
                <th scope="col" className={HEAD}>Måste stå inom villkor</th>
              </tr>
            </thead>
            <tbody>
              {fields.map((field) => (
                <tr key={field.key} className={field.applies ? undefined : "text-slate-500"} data-field-key={field.key}>
                  <th scope="row" className={`${CELL} font-mono font-normal`}>{field.token}</th>
                  <td className={CELL}>{field.label}{field.vatNote ? <span className="block text-slate-600">{field.vatNote}</span> : null}</td>
                  <td className={CELL}>{field.type}</td>
                  <td className={CELL}>{field.products}</td>
                  <td className={CELL}>{field.kinds}</td>
                  <td className={CELL}>{field.applies ? field.usage : "Gäller inte"}</td>
                  <td className={`${CELL} font-mono`}>{field.condition ? `{{#om ${field.condition}}}` : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <details className="mt-3">
        <summary className={SUMMARY}>Villkor ({conditions.length})</summary>
        <p className="mt-2 text-sm text-slate-700">
          Villkoren avgörs av avtalets uppgifter, aldrig av mallen. Skriv <code translate="no">{"{{#om villkor}}"}</code> och <code translate="no">{"{{/om}}"}</code> på egna rader;
          de får nästlas och stå mellan tabellrader.
        </p>
        <div className="mt-2 overflow-x-auto">
          <table className={TABLE}>
            <caption className="sr-only">Villkor som kan användas i avtalsmallen</caption>
            <thead>
              <tr>
                <th scope="col" className={HEAD}>Villkor</th>
                <th scope="col" className={HEAD}>Gäller när</th>
              </tr>
            </thead>
            <tbody>
              {conditions.map((condition) => (
                <tr key={condition.key} data-condition-key={condition.key}>
                  <th scope="row" className={`${CELL} font-mono font-normal`}>{condition.token}</th>
                  <td className={CELL}>{condition.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <details className="mt-3">
        <summary className={SUMMARY}>Kryssrutor ({checkboxes.filter((checkbox) => checkbox.applies).length} gäller {productLabel})</summary>
        <p className="mt-2 text-sm text-slate-700">
          En kryssruta skrivs i början av en rad, till exempel <code translate="no">[ ] villkor.accept: Jag godkänner avtalsvillkoren.</code> Den är aldrig förifylld.
        </p>
        <div className="mt-2 overflow-x-auto">
          <table className={TABLE}>
            <caption className="sr-only">Kryssrutor som kan användas i avtalsmallen</caption>
            <thead>
              <tr>
                <th scope="col" className={HEAD}>Kryssruta</th>
                <th scope="col" className={HEAD}>Betydelse</th>
                <th scope="col" className={HEAD}>Produkter</th>
                <th scope="col" className={HEAD}>Måste finnas i mallen</th>
                <th scope="col" className={HEAD}>Kunden måste kryssa</th>
                <th scope="col" className={HEAD}>Måste stå inom villkor</th>
                <th scope="col" className={HEAD}>Sparas som</th>
              </tr>
            </thead>
            <tbody>
              {checkboxes.map((checkbox) => (
                <tr key={checkbox.key} className={checkbox.applies ? undefined : "text-slate-500"} data-checkbox-key={checkbox.key}>
                  <th scope="row" className={`${CELL} font-mono font-normal`}>{checkbox.token}</th>
                  <td className={CELL}>{checkbox.label}</td>
                  <td className={CELL}>{checkbox.applies ? checkbox.products : `Gäller inte (${checkbox.products})`}</td>
                  <td className={CELL}>{checkbox.requiredInTemplate ? "Ja" : "Nej"}</td>
                  <td className={CELL}>{checkbox.requiredToSign ? "Ja" : "Nej"}</td>
                  <td className={`${CELL} font-mono`}>{checkbox.condition ? `{{#om ${checkbox.condition}}}` : "–"}</td>
                  <td className={CELL}>{checkbox.evidence}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
