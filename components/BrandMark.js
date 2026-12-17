// Símbolo original do Bloudia: um ciclo aberto com traços que avançam, sugerindo troca e fluxo de ideias.
export function brandMarkMarkup({ className = "", label = "Bloudia", decorative = false } = {}) {
  const classes = ["app-mark", className].filter(Boolean).join(" ");
  const a11y = decorative ? 'aria-hidden="true"' : `role="img" aria-label="${label}"`;
  return `<span class="${classes}" ${a11y}>
    <svg class="app-mark-glyph" width="1em" height="1em" viewBox="0 0 48 48" focusable="false" aria-hidden="true">
      <path class="app-mark-core" fill="currentColor" d="M24 5C13.5 5 5 13.5 5 24s8.5 19 19 19 19-8.5 19-19H31.5c0 4.2-3.3 7.5-7.5 7.5s-7.5-3.3-7.5-7.5 3.3-7.5 7.5-7.5V5Z" />
      <path class="app-mark-flow" fill="currentColor" d="M24 17.5 29.3 6.5h13L31.3 17.5H24Zm0 12.5 7.4-12h10.8L30.5 30H24Z" />
    </svg>
  </span>`;
}
