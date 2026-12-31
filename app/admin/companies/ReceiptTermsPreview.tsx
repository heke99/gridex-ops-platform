import { newReceiptDraftVersion, receiptTermsDraft } from '@/lib/production/receiptTermsDefault'

export function ReceiptTermsPreview({ name }: { name: string }) {
  const draft = receiptTermsDraft(newReceiptDraftVersion, name)
  if (!draft) return null
  return (
    <section className="space-y-2 rounded-2xl border border-slate-200 p-4 text-sm leading-6">
      <h3 className="font-bold">Kundens egen elproduktion</h3>
      <p>{draft.introduction} <strong>{draft.payment}</strong> {draft.settlement}</p>
      <p className="text-slate-600">Förslag för det nya bolaget. Villkoren och hur ersättningen dras av behöver granskas och sparas på bolagskortet innan de gäller.</p>
    </section>
  )
}
