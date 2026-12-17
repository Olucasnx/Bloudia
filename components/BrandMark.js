// Monograma único do Bloudia: texto simples, sem imagem ou caixa de fundo.
export function brandMarkMarkup({ className = "", label = "Bloudia", decorative = false } = {}) {
  const classes = ["app-mark", className].filter(Boolean).join(" ");
  const a11y = decorative ? 'aria-hidden="true"' : `role="img" aria-label="${label}"`;
  return `<span class="${classes}" ${a11y}>b</span>`;
}
