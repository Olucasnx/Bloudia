// Marca única do Bloudia: letra "b" em texto, sem imagem externa ou máscara CSS.
export function brandMarkMarkup({ className = "", label = "Bloudia", decorative = false } = {}) {
  const classes = ["app-mark", className].filter(Boolean).join(" ");
  const a11y = decorative ? 'aria-hidden="true"' : `role="img" aria-label="${label}"`;
  return `<span class="${classes}" ${a11y}><span class="app-mark-glyph">b</span></span>`;
}
