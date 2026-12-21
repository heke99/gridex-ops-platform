"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  loadStarterContractTemplateAction,
  previewContractTemplateAction,
  publishContractTemplateAction,
  saveContractTemplateDraftAction,
} from "@/app/admin/company-settings/avtalsmallar/actions";
import type { ContractDocumentCustomerKind, ContractDocumentProductKey } from "@/lib/contract-documents/registry";
import {
  contractTemplateSampleToggleParams,
  type ContractTemplateSampleCustomer,
  type ContractTemplateSampleToggles,
} from "@/lib/contract-template-editor/sampleValues";

export type ContractTemplateEditorIssue = { code: string; message: string; line?: number; key?: string };

export type ContractTemplateEditorProps = {
  productKey: ContractDocumentProductKey;
  customerKind: ContractDocumentCustomerKind;
  productLabel: string;
  kindLabel: string;
  /** Only the company's active owner edits; everyone else (and any old version) is read-only. */
  canEdit: boolean;
  readOnlyReason: string | null;
  initialTitle: string;
  initialSourceText: string;
  /** The draft the editor opened, or null: a save then creates a new draft. */
  draft: { versionId: string; versionNumber: number; bodySha256: string } | null;
  /** The stored version whose text is shown, or null for an empty start. */
  shownVersion: { versionId: string; versionNumber: number; statusLabel: string } | null;
  initialErrors: ContractTemplateEditorIssue[];
  /** The server-rendered preview of the opened text with the default toggles. */
  initialPreview: ContractTemplateEditorPreview | null;
  /** Fastpris and timpris: the starter text is newly written and needs the owner's review. */
  newlyWrittenStarter: boolean;
  sampleCustomers: { value: ContractTemplateSampleCustomer; label: string }[];
  defaultToggles: ContractTemplateSampleToggles;
  pdfPreviewPath: string;
  editorPath: string;
};

type Message = { tone: "ok" | "error"; text: string } | null;

/** A rendered preview, or why there is none (validation or render errors). */
export type ContractTemplateEditorPreview = {
  html: string | null;
  message: string | null;
  errors: ContractTemplateEditorIssue[];
  notes: string[];
};

type PreviewState = ContractTemplateEditorPreview & { text: string };

const PREVIEW_CLASSES = [
  "text-sm leading-6 text-slate-900",
  "[&_h1]:mt-2 [&_h1]:text-xl [&_h1]:font-bold",
  "[&_h2]:mt-5 [&_h2]:text-lg [&_h2]:font-semibold",
  "[&_h3]:mt-4 [&_h3]:font-semibold",
  "[&_p]:mt-2 [&_ul]:mt-2 [&_ul]:list-disc [&_ul]:pl-5",
  "[&_table]:mt-2 [&_table]:w-full [&_table]:border-collapse",
  "[&_th]:border [&_th]:border-slate-200 [&_th]:p-1.5 [&_th]:text-left [&_th]:align-top [&_th]:font-medium",
  "[&_td]:border [&_td]:border-slate-200 [&_td]:p-1.5 [&_td]:align-top",
  "[&_.contract-field]:rounded [&_.contract-field]:bg-emerald-50 [&_.contract-field]:px-0.5",
  "[&_.contract-checkbox_input]:mr-2 [&_.contract-signature]:mt-4 [&_.contract-signature]:rounded-xl",
  "[&_.contract-signature]:border [&_.contract-signature]:border-slate-200 [&_.contract-signature]:p-3",
].join(" ");

function lineOffset(text: string, line: number): { start: number; end: number } {
  const lines = text.split("\n");
  const index = Math.min(Math.max(line, 1), lines.length) - 1;
  const start = lines.slice(0, index).reduce((sum, item) => sum + item.length + 1, 0);
  return { start, end: start + lines[index].length };
}

function issueCount(count: number): string {
  return count === 1 ? "1 fel" : `${count} fel`;
}

export default function ContractTemplateEditor(props: ContractTemplateEditorProps) {
  const router = useRouter();
  const ids = useId();
  const textareaId = `${ids}-text`;
  const titleId = `${ids}-title`;
  const helpId = `${ids}-help`;
  const errorsId = `${ids}-errors`;
  const dialogTitleId = `${ids}-publish-title`;
  const previewHeadingId = `${ids}-preview-heading`;

  const [title, setTitle] = useState(props.initialTitle);
  const [text, setText] = useState(props.initialSourceText);
  const [savedText, setSavedText] = useState(props.initialSourceText);
  const [draft, setDraft] = useState(props.draft);
  const [errors, setErrors] = useState<ContractTemplateEditorIssue[]>(props.initialErrors);
  const [message, setMessage] = useState<Message>(null);
  const [conflict, setConflict] = useState(false);
  const [starter, setStarter] = useState<{ newlyWritten: boolean; previousText: string; previousTitle: string } | null>(null);
  const [toggles, setToggles] = useState<ContractTemplateSampleToggles>(props.defaultToggles);
  const [preview, setPreview] = useState<PreviewState | null>(
    props.initialPreview ? { ...props.initialPreview, text: props.initialSourceText } : null,
  );
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [saving, startSaving] = useTransition();
  const [publishing, startPublishing] = useTransition();
  const [loadingStarter, startLoadingStarter] = useTransition();
  const [previewing, startPreviewing] = useTransition();

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLPreElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const publishTriggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const dirty = props.canEdit && (text !== savedText || (!draft && text.trim() !== "" && !props.shownVersion));
  const lineCount = Math.max(1, text.split("\n").length);
  const canPublish = props.canEdit && Boolean(draft) && !dirty && errors.length === 0 && !conflict;
  const pdfVersion = draft ?? props.shownVersion;
  const busy = saving || publishing || loadingStarter;

  // Warn before leaving the page with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Open the publish dialog modally, focus "Avbryt", and give focus back on close.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!publishOpen || !dialog) return;
    const trigger = publishTriggerRef.current;
    if (!dialog.open) dialog.showModal();
    cancelRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
      trigger?.focus();
    };
  }, [publishOpen]);

  function runPreview(nextToggles: ContractTemplateSampleToggles, sourceText: string) {
    startPreviewing(async () => {
      const result = await previewContractTemplateAction({
        productKey: props.productKey,
        customerKind: props.customerKind,
        sourceText,
        toggles: nextToggles,
      });
      setPreview(result.ok
        ? { html: result.html, text: sourceText, message: null, errors: [], notes: result.notes }
        : { html: null, text: sourceText, message: result.message, errors: result.errors, notes: result.notes });
    });
  }

  function changeToggles(next: ContractTemplateSampleToggles) {
    setToggles(next);
    if (text.trim()) runPreview(next, text);
  }

  function goToLine(line: number) {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const { start, end } = lineOffset(text, line);
    textarea.focus();
    textarea.setSelectionRange(start, end);
    const lineHeight = Number.parseFloat(getComputedStyle(textarea).lineHeight) || 20;
    textarea.scrollTop = Math.max(0, (line - 3) * lineHeight);
  }

  function save() {
    if (!props.canEdit || busy) return;
    const sourceText = text;
    const savedTitle = title;
    setMessage(null);
    startSaving(async () => {
      const result = await saveContractTemplateDraftAction({
        productKey: props.productKey,
        customerKind: props.customerKind,
        title: savedTitle,
        sourceText,
        expectedDraftVersionId: draft?.versionId ?? null,
      });
      if (!result.ok) {
        setConflict(result.conflict);
        if (result.errors.length) setErrors(result.errors);
        setMessage({ tone: "error", text: result.message });
        return;
      }
      setDraft({ versionId: result.versionId, versionNumber: result.versionNumber, bodySha256: result.bodySha256 });
      setSavedText(sourceText);
      setErrors(result.errors);
      setMessage({ tone: "ok", text: result.message });
    });
  }

  function loadStarter() {
    if (!props.canEdit || busy) return;
    setMessage(null);
    startLoadingStarter(async () => {
      const result = await loadStarterContractTemplateAction({ productKey: props.productKey, customerKind: props.customerKind });
      if (!result.ok) {
        setMessage({ tone: "error", text: result.message });
        return;
      }
      setStarter({ newlyWritten: result.newlyWritten, previousText: text, previousTitle: title });
      setText(result.sourceText);
      if (!title.trim()) setTitle(result.title);
      setMessage({ tone: "ok", text: "Startmallen är inläst i rutan. Den är inte sparad förrän du klickar på Spara utkast." });
      runPreview(toggles, result.sourceText);
    });
  }

  function undoStarter() {
    if (!starter) return;
    setText(starter.previousText);
    setTitle(starter.previousTitle);
    setStarter(null);
    setMessage({ tone: "ok", text: "Texten från före startmallen är återställd." });
  }

  function publish() {
    if (!canPublish || !draft) return;
    setPublishError(null);
    startPublishing(async () => {
      const result = await publishContractTemplateAction({
        productKey: props.productKey,
        customerKind: props.customerKind,
        versionId: draft.versionId,
        expectedBodySha256: draft.bodySha256,
      });
      if (!result.ok) {
        setConflict(result.conflict);
        if (result.errors.length) setErrors(result.errors);
        setPublishError(result.message);
        return;
      }
      setPublishOpen(false);
      // A fresh render of the page: the published version, the history and an empty draft slot.
      router.replace(`${props.editorPath}?publicerad=${result.versionNumber}`);
    });
  }

  const pdfQuery = (signed: boolean) => {
    if (!pdfVersion) return null;
    const params = new URLSearchParams({ version: pdfVersion.versionId, ...contractTemplateSampleToggleParams(toggles) });
    if (signed) params.set("signerad", "1");
    return `${props.pdfPreviewPath}?${params.toString()}`;
  };
  const unsignedPdf = pdfQuery(false);
  const signedPdf = pdfQuery(true);
  const previewStale = preview !== null && preview.text !== text;

  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-2">
      <section aria-labelledby={`${ids}-editor-heading`} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4">
        <h2 id={`${ids}-editor-heading`} className="text-lg font-semibold text-slate-950">
          Malltext
          {props.shownVersion ? <span className="ml-2 text-sm font-normal text-slate-600">({props.shownVersion.statusLabel.toLowerCase()}, version {props.shownVersion.versionNumber})</span> : null}
        </h2>
        {!props.canEdit && props.readOnlyReason ? (
          <p className="mt-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700" data-testid="contract-template-read-only">
            {props.readOnlyReason}
          </p>
        ) : null}

        {props.canEdit ? (
          <div className="mt-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={loadStarter} disabled={busy}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700 disabled:opacity-50">
                {loadingStarter ? "Läser startmallen…" : "Börja från startmall"}
              </button>
              {starter ? (
                <button type="button" onClick={undoStarter} disabled={busy}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">
                  Ångra startmallen
                </button>
              ) : null}
            </div>
            <p className="mt-2 text-xs text-slate-600">
              Startmallen ersätter texten i rutan. Inget sparas förrän du klickar på Spara utkast.
              {props.newlyWrittenStarter ? ` Startmallen för ${props.productLabel} är nyskriven text som ägaren behöver granska.` : ""}
            </p>
          </div>
        ) : null}

        <div aria-live="polite">
          {starter?.newlyWritten ? (
            <div className="mt-3 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" data-testid="contract-template-newly-written">
              <p className="font-semibold">Nyskriven text – granska innan du publicerar</p>
              <p className="mt-1">
                Startmallen för {props.productLabel} är inte en av bolagets egna avtalstexter utan nyskriven. Läs igenom hela texten och
                rätta den vid behov innan du publicerar.
              </p>
            </div>
          ) : null}
        </div>

        <label htmlFor={titleId} className="mt-4 grid gap-1 text-sm font-medium text-slate-800">
          Mallens namn
          <input id={titleId} name="title" type="text" value={title} maxLength={200} readOnly={!props.canEdit} autoComplete="off"
            onChange={(event) => setTitle(event.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 read-only:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700" />
        </label>

        <label htmlFor={textareaId} className="mt-4 block text-sm font-medium text-slate-800">Malltext</label>
        <p id={helpId} className="text-xs text-slate-600">
          Fält skrivs som {"{{grupp.falt}}"}, villkor som {"{{#om villkor}} … {{/om}}"} och kryssrutor som {"[ ] nyckel: text"} i början av en rad.
          Se hjälpen nedanför för alla fält.
        </p>
        <div className="mt-1 flex max-h-[70vh] min-h-[24rem] overflow-hidden rounded-xl border border-slate-300 focus-within:outline focus-within:outline-2 focus-within:outline-emerald-700">
          <pre ref={gutterRef} aria-hidden="true"
            className="m-0 w-12 shrink-0 select-none overflow-hidden border-r border-slate-200 bg-slate-50 px-2 py-2 text-right font-mono text-xs leading-5 tabular-nums text-slate-500">
            {Array.from({ length: lineCount }, (_, index) => index + 1).join("\n")}
          </pre>
          <textarea
            id={textareaId}
            name="sourceText"
            ref={textareaRef}
            value={text}
            readOnly={!props.canEdit}
            onChange={(event) => setText(event.target.value)}
            onScroll={(event) => {
              if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop;
            }}
            wrap="off"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            aria-describedby={errors.length ? `${helpId} ${errorsId}` : helpId}
            aria-invalid={errors.length > 0 ? true : undefined}
            className="min-w-0 flex-1 resize-none overflow-auto whitespace-pre bg-white px-3 py-2 font-mono text-xs leading-5 text-slate-900 outline-none read-only:bg-slate-50"
          />
        </div>
        <p className="mt-1 text-xs text-slate-600">
          {lineCount} rader{props.canEdit && dirty ? " · osparade ändringar" : ""}
        </p>

        <div id={errorsId} aria-live="polite">
          {errors.length > 0 ? (
            <div className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900" data-testid="contract-template-errors">
              <p className="font-semibold">Mallen har {issueCount(errors.length)} och kan inte publiceras förrän de är rättade</p>
              <ul className="mt-1 space-y-1">
                {errors.map((issue, index) => (
                  <li key={`${issue.code}-${issue.line ?? "x"}-${index}`}>
                    {issue.line ? (
                      <button type="button" onClick={() => goToLine(issue.line!)}
                        className="text-left underline decoration-rose-400 underline-offset-2 hover:decoration-rose-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-700">
                        {issue.message}
                      </button>
                    ) : issue.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        {message ? (
          message.tone === "error" ? (
            <div role="alert" className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
              <p>{message.text}</p>
              {conflict ? (
                <p className="mt-1">
                  Din text finns kvar i rutan. Kopiera den om du vill behålla den, och{" "}
                  <a href={props.editorPath} className="font-semibold underline">ladda om sidan</a>.
                </p>
              ) : null}
            </div>
          ) : (
            <p role="status" className="mt-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{message.text}</p>
          )
        ) : null}

        {props.canEdit ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" onClick={save} disabled={busy || conflict}
              className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50">
              {saving ? "Sparar utkastet…" : "Spara utkast"}
            </button>
            <button type="button" ref={publishTriggerRef} onClick={() => { setPublishError(null); setPublishOpen(true); }} disabled={!canPublish || busy}
              aria-describedby={`${ids}-publish-hint`}
              className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50">
              Publicera…
            </button>
            <p id={`${ids}-publish-hint`} className="w-full text-xs text-slate-600">
              {conflict ? "Ladda om sidan innan du sparar eller publicerar."
                : !draft ? "Spara ett utkast först; sedan kan det publiceras."
                  : dirty ? "Spara ändringarna innan du publicerar."
                    : errors.length ? "Rätta felen och spara innan du publicerar."
                      : `Utkastet (version ${draft.versionNumber}) kan publiceras.`}
            </p>
          </div>
        ) : null}

        {publishOpen && draft ? (
          <dialog
            ref={dialogRef}
            aria-modal="true"
            aria-labelledby={dialogTitleId}
            onCancel={(event) => {
              event.preventDefault();
              if (!publishing) setPublishOpen(false);
            }}
            className="fixed inset-0 z-50 m-auto w-[calc(100%-2rem)] max-w-lg overflow-visible overscroll-contain border-0 bg-transparent p-0 backdrop:bg-slate-950/60"
          >
            <div className="rounded-3xl bg-white p-6 shadow-2xl">
              <h3 id={dialogTitleId} className="text-lg font-semibold text-slate-950">
                Publicera version {draft.versionNumber} av {props.productLabel} ({props.kindLabel.toLowerCase()})?
              </h3>
              <p className="mt-2 text-sm text-slate-700">
                Den publicerade versionen blir bolagets gällande avtalsmall och låses: den kan inte ändras efteråt, och nästa ändring
                blir ett nytt utkast. En tidigare publicerad version markeras som ersatt men finns kvar i historiken.
              </p>
              {publishError ? (
                <p role="alert" className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{publishError}</p>
              ) : null}
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button type="button" ref={cancelRef} onClick={() => setPublishOpen(false)} disabled={publishing}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">
                  Avbryt
                </button>
                <button type="button" onClick={publish} disabled={publishing}
                  className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50">
                  {publishing ? "Publicerar…" : `Publicera version ${draft.versionNumber}`}
                </button>
              </div>
            </div>
          </dialog>
        ) : null}
      </section>

      <section aria-labelledby={previewHeadingId} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4">
        <h2 id={previewHeadingId} className="text-lg font-semibold text-slate-950">Förhandsvisning med exempeluppgifter</h2>
        <p className="mt-1 text-sm text-slate-700">
          Fälten fylls med påhittade exempeluppgifter (Exempel Kund, testpersonnummer och ett påhittat anläggnings-ID), aldrig med
          riktiga kunduppgifter. Fälten är markerade i texten.
        </p>
        <fieldset className="mt-3 grid gap-3 rounded-2xl border border-slate-200 p-3 text-sm text-slate-800 sm:grid-cols-2" disabled={previewing}>
          <legend className="px-1 text-sm font-semibold text-slate-900">Visa avtalet för</legend>
          <div className="grid gap-1" role="radiogroup" aria-label="Kundtyp">
            {props.sampleCustomers.map((option) => (
              <label key={option.value} className="flex items-center gap-2">
                <input type="radio" name={`${ids}-customer`} value={option.value} checked={toggles.customer === option.value}
                  onChange={() => changeToggles({ ...toggles, customer: option.value })}
                  className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700" />
                {option.label}
              </label>
            ))}
          </div>
          <div className="grid gap-1">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={toggles.campaign} onChange={(event) => changeToggles({ ...toggles, campaign: event.target.checked })} />
              Kampanj eller rabatt
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={toggles.timeLimited} onChange={(event) => changeToggles({ ...toggles, timeLimited: event.target.checked })} />
              Avtalstid eller bindningstid (24 månader)
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={toggles.endsAtTerm} onChange={(event) => changeToggles({ ...toggles, endsAtTerm: event.target.checked })} />
              Avtalet upphör när tiden går ut (utan automatisk förlängning)
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={toggles.phone} onChange={(event) => changeToggles({ ...toggles, phone: event.target.checked })} />
              Telefonnummer angivet (bolag och kund)
            </label>
          </div>
        </fieldset>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => runPreview(toggles, text)} disabled={previewing || !text.trim()}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700 disabled:opacity-50">
            {previewing ? "Uppdaterar…" : "Uppdatera förhandsvisning"}
          </button>
          {unsignedPdf && signedPdf ? (
            <>
              <a href={unsignedPdf} className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">
                Ladda ner PDF (osignerad)
              </a>
              <a href={signedPdf} className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">
                Ladda ner PDF – signerad (exempel)
              </a>
            </>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-slate-600">
          {pdfVersion
            ? `PDF:en visar den sparade versionen ${pdfVersion.versionNumber}${dirty ? ", inte de osparade ändringarna" : ""}.`
            : "PDF:en kan laddas ner när ett utkast är sparat."}
        </p>

        <div aria-live="polite" aria-busy={previewing}>
          {previewStale ? <p className="mt-3 text-xs text-amber-800">Texten har ändrats sedan förhandsvisningen. Klicka på Uppdatera förhandsvisning.</p> : null}
          {preview?.notes.length ? (
            <ul className="mt-3 list-disc pl-5 text-sm text-slate-700">
              {preview.notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          ) : null}
          {preview && !preview.html ? (
            <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950" data-testid="contract-template-preview-refused">
              <p className="font-semibold">{preview.message}</p>
              {preview.errors.length ? (
                <ul className="mt-1 list-disc pl-5">{preview.errors.map((issue, index) => <li key={`${issue.code}-${index}`}>{issue.message}</li>)}</ul>
              ) : null}
            </div>
          ) : null}
        </div>
        {preview?.html ? (
          // renderContractDocumentHtml escapes every value and the template text; nothing here is raw input.
          <div className={`mt-3 max-h-[70vh] overflow-auto rounded-xl border border-slate-200 p-4 ${PREVIEW_CLASSES}`}
            aria-label="Avtalet med exempeluppgifter" role="region" tabIndex={0}
            dangerouslySetInnerHTML={{ __html: preview.html }} />
        ) : !preview ? (
          <p className="mt-3 text-sm text-slate-600">{text.trim() ? "Förhandsvisningen laddas…" : "Skriv eller läs in en malltext för att se förhandsvisningen."}</p>
        ) : null}
      </section>
    </div>
  );
}
