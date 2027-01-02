// Fasta hänvisningar. Varken adressen som öppnades, kontots roller eller bolag följer med.
export const accessRefusal = {
  staff: '/no-access?konto=personal',
  company: '/no-access?konto=bolag',
  platform: '/no-access?konto=plattform',
  superAdmin: '/no-access?konto=superadmin',
  fullCredit: '/no-access?konto=helkredit',
} as const

// Värdet i adressen väljer bara en förklaring. Det används aldrig för att ge åtkomst.
export function accountGuidance(account: unknown): string {
  switch (account) {
    case 'personal':
      return 'Du behöver ett personalkonto för att öppna arbetsytan. Använd Mina sidor för dina egna kundärenden. För att byta konto, logga ut och logga in med ditt personalkonto.'
    case 'bolag':
      return 'Du behöver ett personalkonto med tillgång till ett aktivt bolag. Välj rätt bolag eller be bolagets administratör kontrollera din koppling.'
    case 'plattform':
      return 'Du behöver ett konto som är administratör för hela plattformen. En roll som bolagsadministratör räcker inte. Be plattformens ansvariga om hjälp.'
    case 'superadmin':
      return 'Du behöver rollen superadministratör för plattformen. Be plattformens ansvariga utföra uppgiften eller kontrollera din roll.'
    case 'helkredit':
      return 'Du behöver ett personalkonto med rätt att besluta om helkrediter i valt bolag. Be bolagets administratör kontrollera din ekonomibehörighet.'
    default:
      return 'Du behöver ett personalkonto med läsbehörighet för den här sidan i valt bolag. Välj rätt bolag eller be bolagets administratör kontrollera din roll.'
  }
}
