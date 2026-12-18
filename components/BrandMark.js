// Símbolo original do Bloudia: ciclo aberto com traços de fluxo.
export function brandMarkMarkup({ className = "", label = "Bloudia", decorative = false } = {}) {
  const classes = ["app-mark", className].filter(Boolean).join(" ");
  const a11y = decorative ? 'aria-hidden="true"' : `role="img" aria-label="${label}"`;
  return `<span class="${classes}" ${a11y}>
    <svg class="app-mark-glyph" width="1em" height="1em" viewBox="0 0 48 48" focusable="false" aria-hidden="true">
      <path class="app-mark-core" fill="currentColor" d="M24 5C13.5 5 5 13.5 5 24s8.5 19 19 19 19-8.5 19-19H35.5c0 6.4-5.1 11.5-11.5 11.5S12.5 30.4 12.5 24 17.6 12.5 24 12.5V5Z" />
      <path class="app-mark-flow" d="M27 14 34 7M32 21l7-7" />
    </svg>
  </span>`;
}
