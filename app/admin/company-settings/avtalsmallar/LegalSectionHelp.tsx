import { contractDocumentLegalSectionsFor, type ContractDocumentProductKey } from '@/lib/contract-documents/registry'

const WHEN_TEXT = {
  tidsbestamt: 'Behövs i avtal med bindningstid eller bestämd avtalstid.',
  angerratt: 'Behövs i avtal med ångerrätt. Sätt raden inom {{#om angerratt}}.',
} as const

/** The contents the law requires in the template and the line that marks each of them. */
export default function LegalSectionHelp({ productKey }: { productKey: ContractDocumentProductKey }) {
  return (
    <section aria-labelledby="lagavsnitt-rubrik" className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-700" data-testid="contract-template-legal-sections">
      <h2 id="lagavsnitt-rubrik" className="text-lg font-semibold text-slate-950">Avsnitt som lagen kräver</h2>
      <p className="mt-1">
        Skriv markeringen på en egen rad direkt före texten. Den syns aldrig i avtalet. Kontrollen ser att texten finns, inte vad den säger;
        bolaget ansvarar för innehållet. Startmallarna har redan alla markeringar.
      </p>
      <dl className="mt-3 space-y-3">
        {contractDocumentLegalSectionsFor(productKey).map((section) => (
          <div key={section.key}>
            <dt className="font-semibold text-slate-900">
              <code translate="no">{`[[avsnitt:${section.key}]]`}</code> {section.label}
            </dt>
            <dd>{section.content}{section.when ? ` ${WHEN_TEXT[section.when]}` : ''} <span className="text-slate-600">({section.law})</span></dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
