/** Ikon aplikasi: lembar formulir dengan baris pilihan. */
export function AppLogo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M7 2h13l7 7v19a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#7248b9" />
      <path d="M20 2l7 7h-5a2 2 0 0 1-2-2V2z" fill="#b39ddb" />
      <circle cx="11" cy="15" r="1.6" fill="#fff" />
      <circle cx="11" cy="20" r="1.6" fill="#fff" />
      <circle cx="11" cy="25" r="1.6" fill="#fff" />
      <rect x="14.5" y="14" width="8.5" height="2" rx="1" fill="#fff" />
      <rect x="14.5" y="19" width="8.5" height="2" rx="1" fill="#fff" />
      <rect x="14.5" y="24" width="8.5" height="2" rx="1" fill="#fff" />
    </svg>
  );
}
