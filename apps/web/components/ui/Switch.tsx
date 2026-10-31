"use client";

type Props = {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
  id?: string;
};

export function Switch({ checked, onChange, label, id }: Props) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="group relative inline-flex h-6 w-10 shrink-0 cursor-pointer items-center focus-visible:outline-none"
    >
      <span
        className={`absolute inset-x-1 h-3.5 rounded-full transition-colors ${
          checked ? "bg-[color-mix(in_srgb,var(--brand)_45%,white)]" : "bg-gray-300"
        }`}
      />
      <span
        className={`relative h-5 w-5 rounded-full shadow ring-0 transition-all group-focus-visible:ring-8 group-focus-visible:ring-black/10 ${
          checked ? "translate-x-5 bg-[var(--brand)]" : "translate-x-0 bg-white"
        }`}
      />
    </button>
  );
}
