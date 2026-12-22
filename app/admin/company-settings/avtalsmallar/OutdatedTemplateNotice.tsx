/** Warns that published templates lack content the law requires, so new contracts cannot be sent with them. */
export default function OutdatedTemplateNotice({ templates, canEdit }: { templates: readonly string[]; canEdit: boolean }) {
  if (templates.length === 0) return null
  return (
    <section role="alert" aria-labelledby="avtalsmallar-inaktuella" data-testid="contract-templates-outdated"
      className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <h2 id="avtalsmallar-inaktuella" className="text-base font-semibold">Publicerade mallar behöver uppdateras</h2>
      <p className="mt-1">
        Mallarna nedan saknar uppgifter som avtalet måste ha. Nya avtal kan inte skickas med dem förrän de är uppdaterade och
        publicerade på nytt. Avtal som redan är skickade påverkas inte.
      </p>
      <ul className="mt-2 list-disc pl-5">
        {templates.map((template) => <li key={template}>{template}</li>)}
      </ul>
      <p className="mt-2">
        {canEdit
          ? 'Hämta startmallen, för in bolagets egna ändringar i den och publicera.'
          : 'Bolagets ägare behöver hämta startmallen, föra in bolagets egna ändringar i den och publicera.'}
      </p>
    </section>
  )
}
