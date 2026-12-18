// Marca do Bloudia: ciclo aberto com duas faixas diagonais de fluxo.
export function brandMarkMarkup({ className = "", label = "Bloudia", decorative = false } = {}) {
  const classes = ["app-mark", className].filter(Boolean).join(" ");
  const a11y = decorative ? 'aria-hidden="true"' : `role="img" aria-label="${label}"`;
  return `<span class="${classes}" ${a11y}>
    <svg class="app-mark-glyph" width="1em" height="1em" viewBox="0 0 48 48" focusable="false" aria-hidden="true">
      <g transform="translate(-33.6 -33.6) scale(2.4)">
        <path class="app-mark-core" fill="currentColor" d="M24 16C19.6 16 16 19.6 16 24l7.2 7.7c.3.2.7.3 1.1.3 4.2 0 7.7-3.6 7.7-8h-4.1c0 2.2-1.8 3.9-3.9 4l-3.9-4c0-2.2 1.8-4 4-4v-4Z" />
        <path class="app-mark-flow" fill="currentColor" d="M24 20 28 16h4l-4 4h-4Zm0 4 4-4h4l-4 4h-4Z" />
      </g>
    </svg>
  </span>`;
}
