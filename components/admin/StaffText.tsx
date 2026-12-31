import { plainStaffText } from '@/lib/ui/plainStaffText'

/** Sparad text med vanliga ord. Bara superadmin får originalet, i en hopfälld detalj. */
export function StaffText({ value, empty = '—', technical = false }: { value: string | null | undefined; empty?: string; technical?: boolean }) {
  const shown = plainStaffText(value)
  return <>
    {shown || empty}
    {technical && value && shown !== value.trim() ? <details className="mt-1 text-xs font-normal"><summary className="cursor-pointer font-semibold">Teknisk detalj</summary>
      <span className="mt-1 block whitespace-pre-wrap break-words">{value}</span></details> : null}
  </>
}
