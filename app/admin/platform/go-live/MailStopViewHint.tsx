/** Mejlstoppet gäller alla bolag och visas därför bara i plattformsvyn. */
export function MailStopViewHint() {
  return <p id="mejlstopp" role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
    Här öppnar och stoppar du utskick av mejl för alla bolag, men bara i plattformsvyn. Tryck på Byt vy i vänstermenyn och välj Plattform.
  </p>
}
