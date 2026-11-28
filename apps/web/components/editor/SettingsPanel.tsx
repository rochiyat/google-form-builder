"use client";

import type { ReactNode } from "react";
import { LANGUAGES, type FormSettings, type Language } from "@formbuilder/form-schema";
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
        {toggle("isQuiz", "Jadikan ini kuis", "Atur kunci jawaban dan poin di setiap pertanyaan (menu Kunci jawaban).")}
        {settings.isQuiz && (
          <fieldset className="py-4">
            <legend className="text-sm font-medium">Rilis nilai</legend>
            {(
              [
                ["immediate", "Langsung setelah dikirim", "Responden melihat skornya di halaman konfirmasi."],
                ["manual", "Nanti, setelah tinjauan manual", "Nilai dikirim lewat email saat Anda merilisnya di tab Respons. Mengaktifkan pengumpulan email."],
              ] as const
            ).map(([value, title, desc]) => (
              <label key={value} className="mt-3 flex cursor-pointer items-start gap-3">
                <input
                  type="radio"
                  name="releaseScore"
                  className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--brand)]"
                  checked={(settings.releaseScore ?? "immediate") === value}
                  onChange={() => {
                    set("releaseScore", value);
                    if (value === "manual") set("collectEmail", true); // nilai dikirim ke email responden
                  }}
                />
                <span>
                  <span className="block text-sm">{title}</span>
                  <span className="block text-sm text-[var(--muted)]">{desc}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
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
        {toggle(
          "shuffleQuestions",
          "Acak urutan pertanyaan",
          "Urutan pertanyaan diacak di dalam setiap bagian. Judul, gambar, dan video tetap di tempatnya.",
        )}
        <Row
          title="Bahasa formulir"
          desc="Bahasa tombol, petunjuk, dan pesan validasi untuk responden. Judul dan pertanyaan tetap seperti yang Anda tulis."
          htmlFor="s-language"
        >
          <select
            id="s-language"
            className="select"
            value={settings.language ?? "id"}
            onChange={(e) => set("language", e.target.value as Language)}
          >
            {Object.entries(LANGUAGES).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </Row>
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
