// Marca do Bloudia (o "b" do ícone do app), desenhada inline para herdar a cor do CSS.
const GLYPH = `
      <rect x="108" y="96" width="72" height="320" rx="22" />
      <path fill-rule="evenodd" d="M280 168A124 124 0 1 1 279.9 168ZM280 232A60 60 0 1 0 280.1 232Z" />`;

export function brandMarkMarkup({ className = "", label = "Bloudia", decorative = false } = {}) {
  const classes = className ? `app-mark ${className}` : "app-mark";
  const a11y = decorative ? 'aria-hidden="true"' : `role="img" aria-label="${label}"`;

  return `
    <span class="${classes}" ${a11y}>
      <svg class="app-mark-glyph" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
        <g fill="currentColor">${GLYPH}
        </g>
      </svg>
    </span>
  `;
}
