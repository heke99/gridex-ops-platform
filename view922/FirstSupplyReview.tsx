import { z } from "zod";

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const suffix = z.string().regex(/^[0-9a-f]{8}$/);
const registered = z.string().trim().min(1).max(90)
  .regex(/^[\p{L}\p{M}0-9 .&'()-]+$/u).regex(/\p{L}/u)
  .refine(text => text.replace(/[^0-9]/g, "").length <= 4);
const summary = z.object({
  company: registered, network: registered, customer: suffix, contract: suffix,
  edielId: z.string().regex(/^\d{5}$/).refine(id => !["91100","91999"].includes(id)),
  facility: z.string().regex(/^\d{4}$/),
  mode: z.enum(["specific_date","earliest_possible"]),
  requestedStart: z.string().date().nullable(), automatic: z.boolean(), paused: z.boolean()
}).strict().refine(value => (value.mode === "specific_date") === (value.requestedStart !== null));
const packet = z.object({summary, proof:digest}).strict();
const scope = z.object({
  actor: z.string().uuid(), company: z.string().uuid(), binding: z.string().uuid(),
  release: z.string().uuid(), customer: z.string().uuid(), contract: z.string().uuid()
}).strict();
const owner = scope.extend({
  active: z.literal(true), operator: z.literal(true), approved: z.literal(false),
  selectedCompany: z.string().uuid(), pageCompany: z.string().uuid(),
  disputeClear: z.literal(true), canWrite: z.literal(true), hasEarlierZ03: z.literal(false)
}).strict();
export type Scope = z.infer<typeof scope>;
type Display = z.infer<typeof packet>;
type Source = {
  authorize: () => Promise<unknown>;
  review: (key:Scope) => Promise<unknown>;
  // Must re-lock and compare the displayed digest in the transaction that accepts it.
  confirm: (key:Scope, proof:string, yes:true) => Promise<boolean>;
};
function permitted(current:unknown,expected:unknown): Scope | null {
  const grant=owner.safeParse(current), key=scope.safeParse(expected);
  if (!grant.success || !key.success) return null;
  const s=grant.data;
  if (s.selectedCompany!==s.company || s.pageCompany!==s.company) return null;
  for (const k of Object.keys(key.data) as (keyof Scope)[]) if (key.data[k]!==s[k]) return null;
  return key.data;
}
// Keep this scope and the digest in a server-bound action, never in search parameters.
export async function readSummary(source:Source,expected:Scope):Promise<Display|null> {
  const key=permitted(await source.authorize(),expected);
  if(!key) return null;
  const checked=packet.safeParse(await source.review(key));
  return checked.success ? checked.data : null;
}
export async function decide(source:Source,expected:Scope,seen:string,form:FormData) {
  const selected=form.getAll("first_z03");
  if (selected.length!==1 || selected[0]!=="approve" || !digest.safeParse(seen).success) return "blocked";
  for (const key of form.keys()) if (key!=="first_z03" && !key.startsWith("$ACTION_")) return "blocked";
  try {
    const current=await readSummary(source,expected);
    if(!current || current.summary.paused || current.proof!==seen) return "blocked";
    return (await source.confirm(expected,seen,true))===true ? "saved" : "blocked";
  } catch {
    // Outcome may be unknown. Never retry a write on the user's behalf.
    return "reload";
  }
}
export async function FirstSupplyReview({source,expected,action}:{
  source:Source; expected:Scope; action?:(key:Scope,proof:string,form:FormData)=>Promise<void>
}) {
  const display=await readSummary(source,expected).catch(()=>null);
  if(!display) return <p role="alert">Det går inte att bekräfta ägarens uppdrag och avtalet. Kontrollera bolag och utkast före signering.</p>;
  const v=display.summary;
  return <section aria-labelledby="first-supply">
    <h2 id="first-supply">Första Z03 för {v.company}</h2>
    <p>Kontrollera det osignerade avtalet mot kundkortet. Här visas bara slutet av varje referens.</p>
    <dl><dt>Kund</dt><dd>…{v.customer}</dd><dt>Avtalsutkast</dt><dd>…{v.contract}</dd>
      <dt>Anläggnings-id</dt><dd>…{v.facility}</dd><dt>Nätägare</dt><dd>{v.network} ({v.edielId})</dd>
      <dt>Önskad start</dt><dd>{v.requestedStart ?? "Så snart som möjligt"}</dd></dl>
    <p>{v.automatic
      ? "När kunden har signerat och alla kontroller är klara kan Z03 skickas automatiskt. Övriga kunder väntar på första transportkvittot."
      : "Automatiken är av. Ordna manuell handläggning före signering."}</p>
    {v.paused ? <p role="alert">Utskick är pausade. Vänta med godkännande och signering.</p>
      : action ? <form action={action.bind(null,expected,display.proof)}>
        <label><input type="checkbox" name="first_z03" value="approve" required/> Jag godkänner första Z03 för just den här kunden och avtalet.</label>
        <p>Det här beslutet skickar inget. Signeringsmejlet har ett eget godkännande.</p>
        <button type="submit">Godkänn första Z03</button></form>
      : <p>Förhandsvisning. Inget kan sparas eller skickas här.</p>}
  </section>;
}
