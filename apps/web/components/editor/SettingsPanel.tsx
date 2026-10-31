"use client";

import type { ReactNode } from "react";
import type { FormSettings } from "@formbuilder/form-schema";
import { Switch } from "@/components/ui/Switch";

type Props = {
  settings: FormSettings;
  set: <K extends keyof FormSettings>(k: K, v: FormSettings[K]) => void;
};

export function SettingsPanel({ settings, set }: Props) {
  const toggle = (k: keyof FormSettings, title: string, desc: string) => (
    <Row title={title} desc={desc} htmlFor={`s-${k}`}>
      <Switch id={`s-${k}`} checked={!!settings[k]} onChange={(v) => set(k, v as never)} />
    </Row>
  );

  return (
    <div className="space-y-3">
      <Group title="Jadikan kuis" desc="Tetapkan nilai poin, kunci jawaban, dan nilai otomatis.">
        {toggle("isQuiz", "Jadikan ini kuis", "Responden melihat skornya setelah mengirim.")}
      </Group>

      <Group title="Respons" desc="Kelola cara respons dikumpulkan dan dilindungi.">
        {toggle("acceptingResponses", "Menerima respons", "Matikan untuk menutup formulir.")}
        {toggle("collectEmail", "Kumpulkan alamat email", "Responden wajib mengisi email.")}
        {toggle("limitOneResponse", "Batasi ke 1 respons", "Responden wajib login. Satu akun hanya bisa mengirim sekali.")}
        {toggle("allowEditAfterSubmit", "Izinkan edit setelah mengirim", "Responden dapat mengubah jawabannya.")}
        {toggle("notifyOnResponse", "Notifikasi email untuk respons baru", "Pemilik formulir menerima email ringkasan saat ada respons masuk.")}
      </Group>

      <Group title="Presentasi" desc="Atur tampilan formulir dan pesan untuk responden.">
        {toggle("showProgress", "Tampilkan status progres", "Bilah progres untuk formulir dengan beberapa bagian.")}
        <div className="py-4">
          <label htmlFor="s-confirm" className="text-sm font-medium">
            Pesan konfirmasi
          </label>
          <p className="text-sm text-[var(--muted)]">Ditampilkan setelah responden mengirim.</p>
          <input
            id="s-confirm"
            className="field mt-2"
            value={settings.confirmationMessage}
            onChange={(e) => set("confirmationMessage", e.target.value)}
          />
        </div>
      </Group>
    </div>
  );
}

function Group({ title, desc, children }: { title: string; desc: string; children: ReactNode }) {
  return (
    <section className="card">
      <h2 className="text-lg">{title}</h2>
      <p className="text-sm text-[var(--muted)]">{desc}</p>
      <div className="mt-2 divide-y divide-[var(--line)]">{children}</div>
    </section>
  );
}

function Row({ title, desc, htmlFor, children }: { title: string; desc: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4 py-4">
      <label htmlFor={htmlFor} className="min-w-0 flex-1 cursor-pointer">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-sm text-[var(--muted)]">{desc}</span>
      </label>
      {children}
    </div>
  );
}
