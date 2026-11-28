/** Декоративные 2D-векторные иллюстрации в палитре дизайна (без внешних файлов). */

export function DocumentsIllustration() {
  return (
    <svg
      className="empty-illustration"
      viewBox="0 0 200 160"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="46" y="30" width="94" height="118" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" />
      <rect x="60" y="18" width="94" height="118" rx="10" fill="var(--surface)" stroke="var(--border-strong)" />
      <rect x="76" y="42" width="46" height="6" rx="3" fill="currentColor" opacity="0.9" />
      <rect x="76" y="58" width="62" height="6" rx="3" fill="var(--text-subtle)" opacity="0.55" />
      <rect x="76" y="74" width="54" height="6" rx="3" fill="var(--text-subtle)" opacity="0.55" />
      <rect x="76" y="90" width="62" height="6" rx="3" fill="var(--text-subtle)" opacity="0.55" />
      <rect x="76" y="106" width="34" height="6" rx="3" fill="var(--text-subtle)" opacity="0.35" />
      <circle cx="152" cy="126" r="18" fill="var(--accent)" opacity="0.16" />
      <path d="M146 126l4 4 8-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function WritingIllustration() {
  return (
    <svg
      className="empty-illustration"
      viewBox="0 0 200 160"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="34" y="24" width="104" height="124" rx="10" fill="var(--surface)" stroke="var(--border-strong)" />
      <rect x="52" y="46" width="44" height="6" rx="3" fill="currentColor" opacity="0.9" />
      <rect x="52" y="62" width="68" height="6" rx="3" fill="var(--text-subtle)" opacity="0.55" />
      <rect x="52" y="78" width="60" height="6" rx="3" fill="var(--text-subtle)" opacity="0.55" />
      <rect x="52" y="94" width="68" height="6" rx="3" fill="var(--text-subtle)" opacity="0.55" />
      <rect x="52" y="110" width="40" height="6" rx="3" fill="var(--text-subtle)" opacity="0.35" />
      <path
        d="M150 44l16 16-52 52-20 4 4-20 52-52z"
        fill="var(--surface-2)"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path d="M142 52l16 16" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}
