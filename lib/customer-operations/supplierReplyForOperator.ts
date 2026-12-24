// Display only known business facts. Technical messages can contain personal data.
export function supplierReplyForOperator(notices: unknown): string {
  const codes = new Set(Array.isArray(notices) ? notices.map(item => item?.code) : [])
  const facts = [
    codes.has('current_supplier_binding_period') && 'bindningstid',
    codes.has('current_supplier_termination_fee') && 'brytavgift',
  ].filter(Boolean).join(' och ')
  return facts
    ? `Informera kunden om ${facts} hos nuvarande elleverantör. Det stoppar inte bytet.`
    : 'Kontrollera uppgifterna från nuvarande elleverantör och informera kunden. Svaret stoppar inte bytet.'
}
