import { mailEnvironment } from '@/lib/ui/mailLabels'
import AdminHeader from "@/components/admin/AdminHeader";
import { requirePlatformAdminAccess } from "@/lib/admin/guards";
import { supabaseService } from "@/lib/supabase/service";
import { getOperationalCompanyScope } from "@/lib/tenant/scope";
import { formatAdminDate } from "@/lib/ui/format";
import {
  archiveEdielCertificateAction,
  deleteEdielCertificateAction,
  importEdielP12CertificateAction,
  validateEdielP12EnvCertificateAction,
} from "@/app/admin/ediel/certificates/actions";
import { evaluateCertificateStatus } from "@/lib/ediel/security/certificateStatus";

export const dynamic = "force-dynamic";

type CertificatesPageProps = {
  searchParams?: Promise<{
    certStatus?: string;
    certMessage?: string;
  }>;
};

type CertificateDisplayRow = {
  id: string;
  company_id?: string | null;
  scope?: string | null;
  environment?: string | null;
  display_name?: string | null;
  subject?: string | null;
  issuer?: string | null;
  serial_number?: string | null;
  fingerprint_sha256?: string | null;
  certificate_fingerprint?: string | null;
  valid_from?: string | null;
  valid_to?: string | null;
  certificate_valid_from?: string | null;
  certificate_valid_to?: string | null;
  encryption_status?: string | null;
  last_validation_at?: string | null;
  status?: string | null;
  renewal_window_days?: number | null;
  warning_days_before_expiry?: number | null;
  critical_days_before_expiry?: number | null;
  owner_ediel_id?: string | null;
  owner_subaddress?: string | null;
  message_type?: string | null;
  purpose?: string | null;
  usage?: string | null;
  p12_secret_reference?: string | null;
  p12_secret_ref?: string | null;
  p12_password_secret_ref?: string | null;
  secret_reference?: string | null;
  is_private_material_available?: boolean | null;
  needs_verification?: boolean | null;
  metadata?: Record<string, unknown> | null;
};

function textFromMetadata(
  row: CertificateDisplayRow,
  key: string,
): string | null {
  const value = row.metadata?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function uniqueIdentifierFromMetadata(
  row: CertificateDisplayRow,
): string | null {
  return (
    textFromMetadata(row, "uniqueIdentifier") ??
    textFromMetadata(row, "certificateUniqueIdentifier") ??
    textFromMetadata(row, "expisoftUniqueIdentifier")
  );
}
function p12SecretReference(row: CertificateDisplayRow): string | null {
  return (
    row.p12_secret_reference ??
    row.p12_secret_ref ??
    row.secret_reference ??
    textFromMetadata(row, "p12SecretReference") ??
    textFromMetadata(row, "p12_secret_reference") ??
    textFromMetadata(row, "p12SecretRef") ??
    textFromMetadata(row, "p12_secret_ref")
  );
}

function p12PasswordSecretReference(row: CertificateDisplayRow): string | null {
  return (
    row.p12_password_secret_ref ??
    textFromMetadata(row, "passwordSecretReference") ??
    textFromMetadata(row, "p12PasswordSecretReference") ??
    textFromMetadata(row, "p12_password_secret_ref")
  );
}

function isInboundPrivateEnvReference(row: CertificateDisplayRow): boolean {
  return (
    ["inbound_private", "sender_signing"].includes(
      String(row.usage ?? textFromMetadata(row, "usage") ?? "").toLowerCase()) &&
    String(p12SecretReference(row) ?? "").startsWith("env:")
  );
}

function maskedEnvReference(value: string | null): string {
  if (!value) return "saknas";
  if (!value.startsWith("env:")) return "icke-env";
  return value;
}


async function listCertificateRows(companyId: string | null): Promise<{
  rows: CertificateDisplayRow[];
  companyNames: Map<string, string>;
  warning: string | null;
}> {
  let query = supabaseService
    .from("ediel_certificates")
    .select(
      "id, company_id, scope, environment, display_name, subject, issuer, serial_number, fingerprint_sha256, certificate_fingerprint, valid_from, valid_to, certificate_valid_from, certificate_valid_to, encryption_status, last_validation_at, status, renewal_window_days, warning_days_before_expiry, critical_days_before_expiry, owner_ediel_id, owner_subaddress, message_type, purpose, usage, p12_secret_reference, p12_secret_ref, p12_password_secret_ref, secret_reference, is_private_material_available, needs_verification, metadata",
    )
    .not("status", "in", "(archived,deleted)")
    .order("updated_at", { ascending: false })
    .limit(100);
  // With a selected company: its own certificates plus platform-wide ones.
  if (companyId) query = query.or(`company_id.eq.${companyId},company_id.is.null`);

  const [certificates, companies] = await Promise.all([
    query,
    supabaseService.from("companies").select("id, name"),
  ]);

  const companyNames = new Map(
    ((companies.data ?? []) as Array<{ id: string; name: string | null }>).map(
      (company) => [company.id, company.name ?? company.id],
    ),
  );

  if (certificates.error) {
    return {
      rows: [],
      companyNames,
      warning: "Certifikaten kunde inte läsas. Läs in sidan på nytt innan du registrerar ett certifikat.",
    };
  }

  return {
    rows: (certificates.data ?? []) as CertificateDisplayRow[],
    companyNames,
    warning: null,
  };
}

const certificateLabels: Record<string, string> = {
  platform_shared: 'Delat på plattformen', tenant_owned: 'Bolagets eget', route_specific: 'För en sändningsväg',
  inbound_private: 'Inkommande', sender_signing: 'Signering av utgående meddelanden',
  outbound_recipient: 'Mottagarens certifikat', both: 'Kryptering och signering',
  encryption: 'Kryptering', signing: 'Signering', active: 'Aktivt', valid: 'Giltigt', failed: 'Misslyckad',
  renewal_available: 'Kan förnyas', expiring: 'Går snart ut', critical: 'Kort giltighetstid', expired: 'Utgånget',
  pending_identifier: 'Väntar på certifikat', runtime_validation_required: 'Validering krävs',
  validation_failed: 'Valideringen misslyckades',
}

function certificateLabel(value: string) {
  return Object.hasOwn(certificateLabels, value) ? certificateLabels[value] : 'Uppgift saknas eller är okänd'
}

const certificateErrors = new Map([
  ['Registrera P12/PFX med hänvisningar till miljövariabler.', 'Ange två hänvisningar till miljövariabler för P12/PFX och lösenord. Fil och text är bara för mottagarens publika PEM.'],
  ['Ett mottagarcertifikat för ett bolag eller en sändningsväg kräver verifierad bolagskoppling.', 'Den här sidan kan bara registrera delade mottagarcertifikat. Kontrollera bolagskopplingen.'],
  ['Ange ett enda publikt PEM-certifikat utan annan text eller nycklar.', 'Ladda upp eller klistra in exakt ett publikt PEM-certifikat med start- och slutrad.'],
  ['Välj mottagarens publika certifikat för PEM.', 'Välj Mottagarens publika certifikat under användning när du importerar PEM.'],
  ['Välj kryptering för mottagarens publika certifikat.', 'Välj kryptering för mottagarens publika certifikat.'],
  ['Bolagsbundna P12-certifikat kräver en verifierad bolagskoppling.', 'Ingen registrering gjordes. Den här sidan kan inte verifiera bolagskopplingen. Registrera aldrig ett bolagscertifikat som delat.'],
  ['P12-certifikatet gäller inte för den angivna brevlådan.', 'Ange exakt den tekniska e-postadressen som finns i P12-certifikatet.'],
  ['Ange endast två olika hänvisningar till P12 och lösenord.', 'Ange olika hänvisningar till P12 och lösenord. Lämna fältet för separat nyckel tomt.'],
  ['Ange certifikatets ägare och den tekniska brevlådans e-postadress.', 'Fyll i ägarens Ediel-ID och den tekniska brevlådans e-postadress.'],
  ['Välj ett personligt eller organisatoriskt certifikat som är giltigt idag.', 'Välj ett giltigt certifikat för brevlådan. Kontrollera giltighetstiden.'],
  ['Välj ett systemcertifikat enligt X.509 v3 med en RSA-nyckel på 2048 bitar.', 'Be utfärdaren om ett X.509 v3-systemcertifikat med RSA på 2048 bitar.'],
  ['Certifikatet måste medge signering och nyckelkryptering för e-post.', 'Be utfärdaren kontrollera att nyckelanvändningen är markerad som kritisk och avser signering och nyckelkryptering för e-post.'],
  ['Certifikatet innehåller ett kritiskt tillägg som inte stöds.', 'Be utfärdaren kontrollera certifikatets kritiska tillägg.'],
  ['Certifikatet har ändrats. Registrera det nya med egna hänvisningar.', 'Certifikatet har ändrats. Registrera det nya certifikatet med två nya hänvisningar.'],
  ['Secret reference måste börja med env:, till exempel env:EDIEL_PRODUCTION_SMIME_P12_BASE64.', 'Börja hänvisningen med env: följt av miljövariabelns namn.'],
  ['Secret reference har ogiltigt env-namn. Använd bara stora bokstäver, siffror och underscore.', 'Använd bara stora bokstäver, siffror och understreck efter env:.'],
  ['Ladda upp/klistra in certifikat, klistra in Unika identifieraren eller registrera env-referens för privat P12/PFX.', 'Ladda upp eller klistra in certifikatet, ange dess unika identifierare eller hänvisa till en miljövariabel med env:.'],
  ['Använd antingen env-referens eller uppladdat/inklistrat certifikat, inte båda samtidigt.', 'Välj ett sätt att registrera certifikatet. Rensa PIN, fil och inklistrat innehåll om du använder env:.'],
  ['Både P12 secret reference och password secret reference krävs för env-baserad inbound-dekryptering.', 'Ange miljövariabler för både P12 och lösenordet. Börja med env:.'],
  ['Certifikatet saknar P12 secret reference eller password secret reference.', 'Kontrollera att certifikatet har hänvisningar till både P12 och lösenordet.'],
  ['Env-baserad P12/PFX innehåller privat material och får inte registreras som outbound_recipient.', 'Välj mottagarens publika certifikat. En privat P12/PFX får inte användas som mottagarcertifikat.'],
  ['P12/PFX med privat nyckel får inte importeras som mottagarcertifikat. Importera mottagarens publika .cer/.pem som outbound_recipient i stället.', 'Välj mottagarens publika certifikat i .cer eller .pem utan privat nyckel.'],
  ['Publikt PEM/CER utan privat nyckel får bara importeras som mottagarens publika certifikat (usage=outbound_recipient). För inbound_private/sender_signing krävs vårt privata P12/PFX.', 'Välj mottagarcertifikat för ett publikt certifikat. För dekryptering eller signering krävs eget P12/PFX med privat nyckel.'],
  ['Certifikatuppladdning stöder .p12/.pfx för privata certifikat och .pem/.cer/.crt för mottagarens publika certifikat.', 'Välj .p12 eller .pfx för privata certifikat och .pem, .cer eller .crt för mottagarens publika certifikat.'],
  ['Inklistrad base64 för .p12/.pfx är tom.', 'Klistra in hela det base64-kodade P12- eller PFX-certifikatet.'],
  ['PIN/lösenord krävs för att validera P12-filen.', 'Ange PIN eller lösenord för P12-filen.'],
  ['PIN/lösenord krävs för att validera P12-certifikatet.', 'Ange PIN eller lösenord för P12-certifikatet.'],
  ['PIN/lösenord krävs när inklistrat innehåll är base64-kodad .p12/.pfx.', 'Ange PIN eller lösenord för det inklistrade certifikatet.'],
  ['P12-env innehåller ingen base64-data.', 'Miljövariabeln för P12 är tom. Kontrollera att den innehåller base64-kodade data.'],
  ['P12-filen är tom.', 'P12-filen är tom. Välj en fil med certifikatet.'],
  ['P12-filen innehåller inget publikt certifikat.', 'Välj en P12-fil som innehåller det publika certifikatet.'],
  ['Kunde inte läsa SHA-256 fingerprint från P12-certifikatet.', 'Certifikatets fingeravtryck kunde inte läsas. Kontrollera P12-filen.'],
  ['Inklistrat certifikat måste innehålla BEGIN CERTIFICATE eller vara base64-kodad .p12/.pfx.', 'Ta med BEGIN CERTIFICATE eller klistra in en base64-kodad .p12 eller .pfx.'],
  ['Certifikatet kunde inte raderas. Arkivera det i stället om det fortfarande används av historik eller relationsdata.', 'Certifikatet kunde inte raderas. Arkivera det om det används i historiken.'],
])

function certificateFeedback(status: string, message: string) {
  if (status === 'success') {
    if (message === 'Certifikatet arkiverades/inaktiverades.' || message === 'Certifikatet raderades.') return message
    if (message.startsWith('Mottagarcertifikatet sparades.')) return 'Mottagarcertifikatet sparades. Koppla det till rätt sändningsväg före utskick med S/MIME.'
    if (message.startsWith('Certifikatet sparades.')) return 'Certifikatet sparades. För en delad P12 måste du jämföra SHA-256 med originalet och validera innan certifikatet används.'
    if (message.startsWith('P12 från env validerades.')) return 'P12-certifikatet validerades. Kontrollera giltighetstiden i listan.'
    return 'Läs in sidan på nytt för att kontrollera certifikatet.'
  }
  if (message === 'Certifikat-id saknas.' || message === 'Certifikatet hittades inte.') return 'Certifikatet hittades inte. Läs in sidan på nytt och välj certifikat.'
  const advice = certificateErrors.get(message)
  if (advice) return advice
  // Visa aldrig miljövariabelns namn eller bibliotekets tekniska feltext.
  if (/^(P12|Password) secret reference måste börja med env:\.$/.test(message)) return 'Börja hänvisningen med env: följt av miljövariabelns namn.'
  if (/^(P12|Password) secret reference har ogiltigt env-namn\.$/.test(message)) return 'Använd bara stora bokstäver, siffror och understreck efter env:.'
  if (message.startsWith('P12 secret reference pekar på ')) return 'Miljövariabeln för P12 saknas. Be administratören kontrollera hänvisningen.'
  if (message.startsWith('Password secret reference pekar på ')) return 'Miljövariabeln för lösenordet saknas. Be administratören kontrollera hänvisningen.'
  if (message.startsWith('P12-certifikatet kunde inte öppnas med angiven PIN.')) return 'P12-certifikatet kunde inte öppnas. Kontrollera PIN och att filen är en giltig .p12 eller .pfx.'
  if (message.startsWith('Det inklistrade PEM-certifikatet kunde inte läsas.')) return 'PEM-certifikatet kunde inte läsas. Klistra in hela certifikatet med start- och slutrad.'
  return 'Åtgärden kunde inte bekräftas. Kontrollera certifikatets uppgifter och läs in sidan på nytt.'
}

export default async function EdielCertificatesPage({
  searchParams,
}: CertificatesPageProps) {
  const context = await requirePlatformAdminAccess();
  const resolvedSearchParams = await searchParams;
  const certStatus =
    resolvedSearchParams?.certStatus === "success"
      ? "success"
      : resolvedSearchParams?.certStatus === "error"
        ? "error"
        : null;
  const certMessage = resolvedSearchParams?.certMessage ?? null;
  const companyScope = await getOperationalCompanyScope(context.userId);
  const { rows, companyNames, warning } = await listCertificateRows(
    companyScope.companyId,
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader
        title="Ediel certifikat"
        subtitle="Uppgifter om certifikaten som skyddar meddelandena. Nycklarna förvaras separat."
        userEmail={context.email}
        workspaceName="Platform"
        workspaceMode="platform"
      />
      <main className="space-y-6 p-8">
        {certStatus && certMessage ? (
          <section
            className={`rounded-2xl border px-4 py-3 text-sm font-semibold ${
              certStatus === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-red-200 bg-red-50 text-red-800"
            }`}
          >
            {certificateFeedback(certStatus, certMessage)}
          </section>
        ) : null}
        {warning ? (
          <section className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
            {warning}
          </section>
        ) : null}
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-xl font-black text-slate-950">
            Lägg till certifikat
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-700">
            Plattformsadministratörer kan registrera S/MIME-certifikat. Använd vårt P12/PFX
            för inkommande meddelanden eller signering och mottagarens publika PEM/CER
            för utgående kryptering. Koppla mottagarens certifikat till rätt sändningsväg.
          </p>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div className="text-sm font-black text-slate-950">
                1. Vårt privata P12/PFX
              </div>
              <p className="mt-2 text-xs leading-5 text-slate-700">
                I produktion ska certifikatet och lösenordet finnas i miljövariabler hos Vercel.
                Ange bara hänvisningar till variablerna i formuläret.
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
              <div className="text-sm font-black text-emerald-950">
                2. Mottagarens publika certifikat
              </div>
              <p className="mt-2 text-xs leading-5 text-emerald-900">
                För utgående avtalsärenden väljer du mottagarens publika certifikat
                och kopplar det till rätt sändningsväg och mottagare.
              </p>
            </div>
            <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4">
              <div className="text-sm font-black text-blue-950">
                3. Byt certifikat säkert
              </div>
              <p className="mt-2 text-xs leading-5 text-blue-900">
                Behåll det gamla certifikatet och båda dess miljövariabler under
                bytet så att även meddelanden krypterade med den gamla nyckeln
                kan öppnas.
              </p>
            </div>
          </div>
          <div className="mt-4 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-950">
            <div className="font-black">Ombud för elbolag</div>
            <p className="mt-1">
              För ett delat transportcertifikat anger du ombudets Ediel-ID som ägare.
              Varje elbolag behåller sitt eget Ediel-ID i bolagets inställningar.
              För bolagets eget certifikat anger du bolagets Ediel-ID som ägare.
              Ett inkommande meddelande hör till den juridiska mottagaren.
              För en kvittens kontrolleras även det skickade originalet.
            </p>
          </div>

          <form
            action={importEdielP12CertificateAction}
            className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4"
          >
            <p id="p12-scope" className="text-sm text-slate-700 md:col-span-2 xl:col-span-4">
              P12 via miljövariabler kan bara registreras för delad användning här.
              Bolagets egna certifikat och certifikat för en viss sändningsväg kräver en verifierad bolagskoppling.
              För en delad P12 anger du certifikatets ägare, brevlådans adress och två
              nya hänvisningar till miljövariabler. Lämna fil och certifikattext tomma. Välj
              Generellt för alla meddelandetyper. Jämför SHA-256 med originalet innan
              du aktiverar certifikatet.
            </p>
            <input aria-label="Certifikatets namn"
              name="displayName"
              placeholder="Certifikatets namn"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input aria-label="Brevlåda"
              name="mailboxEmail"
              placeholder="Brevlåda"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <select aria-label="Omfattning" aria-describedby="p12-scope"
              name="scope"
              defaultValue="platform_shared"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="platform_shared">Delat på plattformen</option>
              <option value="tenant_owned">Bolagets eget</option>
              <option value="route_specific">För en sändningsväg</option>
            </select>
            <select aria-label="Miljö"
              name="environment"
              defaultValue="test"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="test">Test</option>
              <option value="production">Produktion</option>
            </select>
            <p id="certificate-purpose-help" className="text-sm text-slate-700 md:col-span-2 xl:col-span-4">
              Välj Kryptering för inkommande Ediel-post. Om du registrerar ett separat
              signeringscertifikat behöver du ändra syftet till Signering.
            </p>
            <select aria-label="Certifikatets användning" aria-describedby="certificate-purpose-help"
              name="certificateUsage"
              defaultValue="inbound_private"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="inbound_private">
                Vårt privata certifikat
              </option>
              <option value="sender_signing">
                Vårt signeringscertifikat
              </option>
              <option value="outbound_recipient">
                Mottagarens publika certifikat
              </option>
            </select>
            <select aria-label="Certifikatets syfte" aria-describedby="certificate-purpose-help"
              name="certificatePurpose"
              defaultValue="encryption"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="both">Kryptering och signering</option>
              <option value="encryption">Kryptering</option>
              <option value="signing">Signering</option>
            </select>
            <input aria-label="Certifikatets ägare Ediel-ID, t.ex. 21660 eller 91100"
              name="ownerEdielId"
              placeholder="Certifikatets ägare Ediel-ID, t.ex. 21660 eller 91100"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input aria-label="Ägarens extra adress"
              name="ownerSubaddress"
              placeholder="Ägarens extra adress"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input aria-label="Ombud/transport Ediel-ID (tomt = ägarens ombudsrelation)"
              name="ombudEdielId"
              placeholder="Ombud/transport Ediel-ID (tomt = ägarens ombudsrelation)"
              className="rounded-xl border border-blue-300 bg-blue-50 px-3 py-2 text-sm"
            />
            <select aria-label="Meddelandetyp"
              name="messageType"
              defaultValue="PRODAT"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="PRODAT">Avtalsärenden</option>
              <option value="UTILTS">Mätvärden</option>
              <option value="APERAK">Svar på meddelandet</option>
              <option value="CONTRL">Mottagningskvitto</option>
              <option value="">Generellt</option>
            </select>
            <input aria-label="Hänvisning till P12, t.ex. env:EDIEL_PRODUCTION_SMIME_P12_NEXT_BASE64"
              name="p12SecretReference"
              placeholder="Hänvisning till P12, t.ex. env:EDIEL_PRODUCTION_SMIME_P12_NEXT_BASE64"
              className="rounded-xl border border-blue-300 bg-blue-50 px-3 py-2 text-sm"
            />
            <input aria-label="Hänvisning till lösenord, t.ex. env:EDIEL_PRODUCTION_SMIME_P12_NEXT_PASSWORD"
              name="passwordSecretReference"
              placeholder="Hänvisning till lösenord, t.ex. env:EDIEL_PRODUCTION_SMIME_P12_NEXT_PASSWORD"
              className="rounded-xl border border-blue-300 bg-blue-50 px-3 py-2 text-sm"
            />
            <input aria-label="Hänvisning till separat privat nyckel (valfritt)"
              name="privateKeySecretReference"
              placeholder="Hänvisning till separat privat nyckel (valfritt)"
              className="rounded-xl border border-blue-200 px-3 py-2 text-sm"
            />
            <input aria-label="Certifikatfil"
              name="certificateFile"
              type="file"
              accept=".pem,.cer,.crt"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm md:col-span-2"
            />
            <textarea aria-label="Klistra in mottagarens publika PEM-certifikat"
              name="certificateText"
              rows={8}
              placeholder="Klistra in mottagarens publika PEM-certifikat"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm md:col-span-2 xl:col-span-4"
            />
            <textarea aria-label="Eller klistra bara in Unika identifieraren här (ingen PDF behövs). Den sparas som väntande identifierare tills certifikatet finns."
              name="uniqueIdentifier"
              rows={3}
              placeholder="Eller klistra bara in Unika identifieraren här (ingen PDF behövs). Den sparas som väntande identifierare tills certifikatet finns."
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm md:col-span-2 xl:col-span-4"
            />
            <p className="text-xs leading-5 text-slate-600 md:col-span-2 xl:col-span-4">
              För inkommande meddelanden lämnar du fil, certifikattext och unik identifierare tomma
              och sparar bara hänvisningar till miljövariablerna. För utgående meddelanden väljer du
              Mottagarens publika certifikat och anger ett enda PEM-certifikat. Klistra aldrig in P12-data eller lösenord här.
            </p>
            <button className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white">
              Spara certifikat
            </button>
          </form>
        </section>

        <div className="overflow-x-auto rounded-3xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-100 text-left text-xs uppercase tracking-[0.14em] text-slate-600">
              <tr>
                <th className="p-4">Certifikat</th>
                <th className="p-4">Omfattning</th>
                <th className="p-4">Bolag</th>
                <th className="p-4">Giltigt</th>
                <th className="p-4">Förnyelse</th>
                <th className="p-4">Status</th>
                <th className="p-4">Åtgärder</th>
              </tr>
            </thead>
            <tbody>
              {!warning && rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-sm text-slate-600">
                    Inga certifikat registrerade.
                  </td>
                </tr>
              ) : null}
              {rows.map((row) => {
                const certStatus = evaluateCertificateStatus(row);
                const inboundEnvReference = isInboundPrivateEnvReference(row);
                const envValidationStatus = textFromMetadata(row, "envP12ValidationStatus");
                const ombudEdielId =
                  textFromMetadata(row, "ombudEdielId") ??
                  textFromMetadata(row, "delegatedByEdielId") ??
                  textFromMetadata(row, "representativeEdielId");
                const displayName =
                  row.display_name ??
                  textFromMetadata(row, "displayName") ??
                  "Ediel certifikat";
                const fingerprint =
                  row.fingerprint_sha256 ??
                  row.certificate_fingerprint ??
                  textFromMetadata(row, "fingerprintSha256");
                const subject =
                  row.subject ??
                  textFromMetadata(row, "subject") ??
                  "Certifikatsnamn saknas";
                const scope =
                  row.scope ??
                  textFromMetadata(row, "scope") ??
                  "platform_shared";
                const environment =
                  row.environment ??
                  textFromMetadata(row, "environment") ??
                  "test";
                const usage =
                  row.usage ?? textFromMetadata(row, "usage") ?? "usage saknas";
                const purpose =
                  row.purpose ??
                  textFromMetadata(row, "purpose") ??
                  "purpose saknas";
                const ownerEdielId =
                  row.owner_ediel_id ??
                  textFromMetadata(row, "ownerEdielId") ??
                  textFromMetadata(row, "owner_ediel_id");
                const ownerSubaddress =
                  row.owner_subaddress ??
                  textFromMetadata(row, "ownerSubaddress") ??
                  textFromMetadata(row, "owner_subaddress");
                const messageType =
                  row.message_type ??
                  textFromMetadata(row, "messageType") ??
                  textFromMetadata(row, "message_type");
                const uniqueIdentifier = uniqueIdentifierFromMetadata(row);
                return (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="p-4">
                      <div className="font-semibold text-slate-950">
                        {displayName}
                      </div>
                      <div className="mt-1 break-all font-mono text-xs text-slate-600">
                        {fingerprint && /^[0-9a-f]{64}$/i.test(fingerprint)
                          ? `SHA-256 ${fingerprint}` : fingerprint ?? "Fingeravtryck saknas"}
                      </div>
                      <div className="mt-1 text-xs text-slate-600">
                        {subject}
                      </div>
                      <div className="mt-1 text-xs font-semibold text-slate-700">
                        {certificateLabel(usage)} · {certificateLabel(purpose)} · Ägare {ownerEdielId ?? "saknas"}
                        {ownerSubaddress ? `:${ownerSubaddress}` : ""}
                        {messageType ? ` · ${messageType}` : ""}
                      </div>
                      {ombudEdielId ? (
                        <div className="mt-1 text-xs font-semibold text-blue-700">
                          Ombud/transport: Div3rsa/Gridex Ediel-ID {ombudEdielId}
                        </div>
                      ) : null}
                      {inboundEnvReference ? (
                        <div className="mt-2 rounded-xl border border-blue-100 bg-blue-50 p-2 text-xs leading-5 text-blue-900">
                          <div className="font-bold">Inkommande P12 via miljövariabel</div>
                          <div>P12: {maskedEnvReference(p12SecretReference(row))}</div>
                          <div>Lösenord: {maskedEnvReference(p12PasswordSecretReference(row))}</div>
                          <div>Validering: {envValidationStatus ? certificateLabel(envValidationStatus) : "ej körd"}</div>
                        </div>
                      ) : null}
                      {uniqueIdentifier ? (
                        <div className="mt-1 text-xs font-semibold text-amber-700">
                          Unik identifierare: {uniqueIdentifier}
                        </div>
                      ) : null}
                    </td>
                    <td className="p-4">
                      {certificateLabel(scope)} · {mailEnvironment(environment)}
                    </td>
                    <td className="p-4">
                      {row.company_id
                        ? (companyNames.get(row.company_id) ?? "Okänt bolag")
                        : "Plattform"}
                    </td>
                    <td className="p-4 whitespace-nowrap">
                      {formatAdminDate(row.valid_from ?? row.certificate_valid_from)} –{" "}
                      {formatAdminDate(row.valid_to ?? row.certificate_valid_to)}
                    </td>
                    <td className="p-4 text-xs text-slate-700">
                      Förnyelse från {formatAdminDate(certStatus.renewalAvailableFrom)} ·{" "}
                      {certStatus.daysUntilExpiry ?? "—"} dagar kvar
                    </td>
                    <td className="p-4">
                      <div className="font-semibold text-slate-950">
                        {certificateLabel(certStatus.status)}
                      </div>
                      <div className="mt-1 text-xs text-slate-600">
                        {certStatus.message}
                      </div>
                    </td>
                    <td className="space-y-2 p-4">
                      {inboundEnvReference ? (
                        <form action={validateEdielP12EnvCertificateAction}>
                          <input
                            type="hidden"
                            name="certificateId"
                            value={row.id}
                          />
                          {row.status === "runtime_validation_required" ? (
                            <label className="mb-2 block text-sm">
                              <input type="checkbox" required name="expectedFingerprint" value={fingerprint ?? ""} />{" "}
                              Jag har jämfört SHA-256 med originalet och vill aktivera certifikatet.
                            </label>
                          ) : null}
                          <button className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-800">
                            Validera P12 från miljövariabel
                          </button>
                        </form>
                      ) : null}
                      <form action={archiveEdielCertificateAction}>
                        <input
                          type="hidden"
                          name="certificateId"
                          value={row.id}
                        />
                        <button className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800">
                          Arkivera
                        </button>
                      </form>
                      <details>
                        <summary className="cursor-pointer text-xs font-bold text-slate-600">
                          Mer
                        </summary>
                        <form action={deleteEdielCertificateAction} className="mt-2">
                          <input
                            type="hidden"
                            name="certificateId"
                            value={row.id}
                          />
                          <button className="rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700">
                            Radera permanent
                          </button>
                        </form>
                      </details>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}
