let mascotSequence = 0;

export function mascotMarkup({ className = "", label = "Mascote do Bloudia", decorative = false } = {}) {
  const uid = `mascot-${++mascotSequence}`;
  const headClip = `${uid}-head`;
  const torsoClip = `${uid}-torso`;
  const classes = className ? `mascot ${className}` : "mascot";
  const a11y = decorative ? 'aria-hidden="true" focusable="false"' : `role="img" aria-label="${label}"`;

  return `
    <svg class="${classes}" viewBox="0 0 320 380" xmlns="http://www.w3.org/2000/svg" ${a11y}>
      <defs>
        <clipPath id="${headClip}"><rect x="56" y="36" width="208" height="190" rx="46" /></clipPath>
        <clipPath id="${torsoClip}"><rect x="85" y="204" width="150" height="126" rx="34" /></clipPath>
      </defs>
      <ellipse class="mascot-shadow" cx="160" cy="366" rx="80" ry="10" fill="#000000" opacity="0.3" />
      <g class="mascot-figure">
        <g class="mascot-feet">
          <ellipse cx="130" cy="347" rx="27" ry="19" fill="#BCE6FA" />
          <ellipse cx="190" cy="347" rx="27" ry="19" fill="#BCE6FA" />
        </g>
        <g class="mascot-arms">
          <g class="mascot-arm mascot-arm--left">
            <path d="M106 238 C92 260 80 284 75 302" fill="none" stroke="#2E7BDB" stroke-width="30" stroke-linecap="round" />
            <circle cx="73" cy="312" r="26" fill="#BCE6FA" />
          </g>
          <g class="mascot-arm mascot-arm--right">
            <path d="M214 238 C228 260 240 284 245 302" fill="none" stroke="#2E7BDB" stroke-width="30" stroke-linecap="round" />
            <circle cx="247" cy="312" r="26" fill="#BCE6FA" />
          </g>
        </g>
        <g class="mascot-torso">
          <rect x="85" y="204" width="150" height="126" rx="34" fill="#6DB8E9" />
          <g clip-path="url(#${torsoClip})">
            <rect x="85" y="282" width="150" height="32" fill="#2E7BDB" />
            <rect x="85" y="314" width="150" height="16" fill="#2464B8" />
          </g>
        </g>
        <g class="mascot-head">
          <g clip-path="url(#${headClip})">
            <rect x="56" y="36" width="208" height="190" fill="#6DB8E9" />
            <path d="M46 80 Q160 108 274 80 V36 H46 Z" fill="#2E7BDB" />
            <path d="M46 80 Q160 108 274 80 L274 108 Q160 136 46 108 Z" fill="#A8DFF7" />
          </g>
          <g class="mascot-glasses" fill="none" stroke="#1C3B6B" stroke-width="9">
            <rect x="66" y="104" width="82" height="88" rx="22" fill="#FFFFFF" />
            <rect x="172" y="104" width="82" height="88" rx="22" fill="#FFFFFF" />
            <path d="M148 148 Q160 138 172 148" stroke-linecap="round" />
            <path d="M66 148 L50 148" stroke-linecap="round" />
            <path d="M254 148 L270 148" stroke-linecap="round" />
          </g>
          <g class="mascot-eye mascot-eye--left">
            <circle cx="107" cy="150" r="19" fill="#1C3B6B" />
            <circle cx="115" cy="141" r="6.5" fill="#FFFFFF" />
            <circle cx="99" cy="160" r="3.2" fill="#FFFFFF" />
          </g>
          <g class="mascot-eye mascot-eye--right">
            <circle cx="213" cy="150" r="19" fill="#1C3B6B" />
            <circle cx="221" cy="141" r="6.5" fill="#FFFFFF" />
            <circle cx="205" cy="160" r="3.2" fill="#FFFFFF" />
          </g>
          <ellipse cx="160" cy="210" rx="8" ry="9.5" fill="#1C3B6B" />
        </g>
      </g>
    </svg>
  `;
}
