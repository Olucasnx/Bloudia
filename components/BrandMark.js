// Símbolo original do Bloudia: conversa aberta com um brilho de ideia no centro.
export function brandMarkMarkup({ className = "", label = "Bloudia", decorative = false } = {}) {
  const classes = ["app-mark", className].filter(Boolean).join(" ");
  const a11y = decorative ? 'aria-hidden="true"' : `role="img" aria-label="${label}"`;
  return `<span class="${classes}" ${a11y}>
    <svg class="app-mark-glyph" width="1em" height="1em" viewBox="0 0 48 48" focusable="false" aria-hidden="true">
      <path class="app-mark-dialogue" d="M23.7 6.5C14.1 6.5 6.7 12.9 6.7 21.1c0 4.7 2.3 8.8 6.2 11.5l-.8 7.2 7.5-4.2c1.3.4 2.7.6 4.1.6h1.7" />
      <path class="app-mark-reply" d="M29.1 11.8c6.8.3 11.8 4.8 11.8 10.9 0 3.4-1.6 6.4-4.4 8.3" />
      <path class="app-mark-spark" d="m26 15.8 2.8 6.1 6.2 2.8-6.2 2.8-2.8 6.1-2.8-6.1-6.2-2.8 6.2-2.8z" />
    </svg>
  </span>`;
}
