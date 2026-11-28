"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CircleAlert, FileText, Link2, LoaderCircle, Pencil, Star, Upload, X } from "lucide-react";
import {
  OTHER,
  isQuestion,
  newSeed,
  nextSectionIndex,
  respondentText,
  shuffleForm,
  validationMessage,
  type Answer,
  type Answers,
  type FormTheme,
  type Item,
  type RespondentText,
} from "@formbuilder/form-schema";
import { api, ApiError, getMe, loginUrl, type PublicForm, type User } from "@/lib/api";
import { fileNameOf, uploadFile } from "@/lib/upload";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { HeaderImage } from "@/components/ui/HeaderImage";
import { themeStyle } from "@/lib/theme";
import { Turnstile, type TurnstileHandle } from "./Turnstile";

type Result = { id: string; message: string; score?: number; maxScore?: number; scorePending?: boolean; editToken?: string };

type Props = {
  slug: string;
  form: PublicForm;
  /** Jawaban awal dari link isian otomatis atau respons yang sedang diedit. */
  initialAnswers?: Answers;
  /** Mode "link isian otomatis" (editor): tanpa validasi wajib/kirim; tombol akhir memanggil fungsi ini. */
  onPrefill?: (answers: Answers) => void;
  /** Mode edit respons yang sudah dikirim (token dari link edit). */
  edit?: { responseId: string; token: string };
  /** Seed urutan acak; dibuat server agar hasil render server dan browser sama. Tanpa seed: acak di browser. */
  seed?: number;
};

export function FormRenderer({ slug, form, initialAnswers, onPrefill, edit, seed }: Props) {
  const { settings, theme } = form;
  const lang = settings.language ?? "id";
  const t = respondentText(lang);
  const prefilling = !!onPrefill;
  // Urutan tampilan (bisa diacak). Percabangan tetap dihitung dari form.schema asli agar sama dengan server.
  const [schema] = useState(() =>
    prefilling ? form.schema : shuffleForm(form.schema, settings, seed ?? newSeed()),
  );
  const [answers, setAnswers] = useState<Answers>(initialAnswers ?? {});
  const [email, setEmail] = useState("");
  const [current, setCurrent] = useState(0);
  const [history, setHistory] = useState<number[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Satu pengumuman untuk pembaca layar saat validasi gagal (bukan satu per pertanyaan).
  const [alert, setAlert] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  // undefined = belum dicek, null = tidak login.
  const [me, setMe] = useState<User | null | undefined>(undefined);
  const needsLogin = settings.limitOneResponse && !prefilling && !edit;
  const [captcha, setCaptcha] = useState<string | null>(null);
  const captchaRef = useRef<TurnstileHandle>(null);

  useEffect(() => {
    if (needsLogin || settings.collectEmail) getMe().then(setMe);
  }, [needsLogin, settings.collectEmail]);

  // Bahasa halaman mengikuti bahasa formulir (pembaca layar memakai pelafalan yang benar).
  useEffect(() => {
    const prev = document.documentElement.lang;
    document.documentElement.lang = lang;
    return () => {
      document.documentElement.lang = prev;
    };
  }, [lang]);

  // Pindah halaman atau selesai mengirim: fokus ke judul agar pembaca layar mulai dari atas.
  const heading = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    heading.current?.focus();
  }, [current, result]);

  // setTimeout (bukan requestAnimationFrame): tetap jalan setelah render walau tab di latar belakang.
  const focusQuestion = (id: string) =>
    setTimeout(() => {
      const box = document.getElementById(`q-${id}`);
      const field = box?.querySelector<HTMLElement>("input, textarea, select, button");
      box?.scrollIntoView({ behavior: "smooth", block: "center" });
      field?.focus({ preventScroll: true });
    }, 0);

  const section = schema.sections[current];
  const isLast = nextSectionIndex(form.schema, current, answers) === -1;
  // Validasi respons diperiksa langsung saat mengetik, seperti Google Forms.
  const setAnswer = (item: Item, a: Answer) => {
    setAnswers((prev) => ({ ...prev, [item.id]: a }));
    const msg = isBlank(a) ? "" : validationMessage(item, a, lang);
    if (msg) setErrors((prev) => ({ ...prev, [item.id]: msg }));
    else if (errors[item.id]) setErrors(({ [item.id]: _, ...rest }) => rest);
    if (alert && !msg) setAlert(null);
  };

  if (!settings.acceptingResponses && !prefilling) {
    return (
      <Shell theme={theme} lang={lang}>
        <TitleCard title={form.title}>
          <p className="mt-4 text-sm">{t.closed}</p>
        </TitleCard>
      </Shell>
    );
  }

  if (needsLogin && me === null) {
    return (
      <Shell theme={theme} lang={lang}>
        <TitleCard title={form.title}>
          <p className="mt-4 text-sm">{t.loginRequired}</p>
          <a href={loginUrl(`/f/${slug}`)} className="btn btn-primary mt-5">
            {t.login}
          </a>
        </TitleCard>
      </Shell>
    );
  }

  if (result) {
    return (
      <Shell theme={theme} lang={lang}>
        <TitleCard title={form.title} headingRef={heading}>
          <p className="mt-4 text-sm">{result.message}</p>
          {result.maxScore !== undefined && (
            <p className="mt-4 inline-block rounded-md bg-[color-mix(in_srgb,var(--brand)_10%,white)] px-4 py-2 font-medium">
              {t.score(result.score ?? 0, result.maxScore)}
            </p>
          )}
          {result.scorePending && (
            <p className="mt-4 text-sm text-[var(--muted)]">{t.scorePending}</p>
          )}
          {result.editToken && <EditLink slug={slug} responseId={result.id} token={result.editToken} t={t} />}
          <a className="mt-5 block w-fit text-sm text-[#1a73e8] underline-offset-2 hover:underline" href={`/f/${encodeURIComponent(slug)}`}>
            {t.submitAnother}
          </a>
        </TitleCard>
      </Shell>
    );
  }

  // Validasi ringan di client agar responden cepat tahu; server tetap validasi ulang penuh.
  function checkSection(): boolean {
    if (prefilling) return true; // link isian otomatis boleh berisi sebagian jawaban
    const errs: Record<string, string> = {};
    for (const it of section.items) {
      if (!isQuestion(it.type)) continue;
      const a = answers[it.id];
      if (!a || isBlank(a)) {
        if (it.required) errs[it.id] = t.questionRequired;
        continue;
      }
      if (a.choices?.includes(OTHER) && !a.other?.trim()) errs[it.id] = t.fillOther;
      const msg = validationMessage(it, a, lang);
      if (msg) errs[it.id] = msg;
    }
    if (askEmail && !email.includes("@")) errs._email = t.emailRequired;
    setErrors(errs);
    const ids = Object.keys(errs);
    setAlert(ids.length ? t.fixBeforeNext(ids.length) : null);
    if (ids.length) focusQuestion(ids[0]);
    return !ids.length;
  }

  function next() {
    if (!checkSection()) return;
    const n = nextSectionIndex(form.schema, current, answers);
    if (n === -1) return onPrefill ? onPrefill(answers) : submit();
    setHistory((h) => [...h, current]);
    setCurrent(n);
    window.scrollTo({ top: 0 });
  }

  function back() {
    setCurrent(history.at(-1) ?? 0);
    setHistory((h) => h.slice(0, -1));
    window.scrollTo({ top: 0 });
  }

  function clearForm() {
    setAnswers({});
    setEmail("");
    setErrors({});
    setHistory([]);
    setCurrent(0);
    window.scrollTo({ top: 0 });
  }

  async function submit() {
    if (needsCaptcha && !captcha) {
      setErrors({ _form: t.captchaNeeded });
      return;
    }
    setSubmitting(true);
    try {
      const base = `/public/forms/${encodeURIComponent(slug)}/responses`;
      const r = edit
        ? {
            ...(await api<Result>(`${base}/${edit.responseId}`, {
              method: "PUT",
              body: JSON.stringify({ token: edit.token, versionId: form.versionId, answers }),
            })),
            editToken: edit.token, // token lama tetap berlaku
          }
        : await api<Result>(base, {
            method: "POST",
            body: JSON.stringify({ versionId: form.versionId, email, answers, captchaToken: captcha ?? "" }),
          });
      setResult(r);
      window.scrollTo({ top: 0 });
    } catch (e) {
      // Token Turnstile hanya berlaku sekali; minta token baru untuk percobaan berikutnya.
      captchaRef.current?.reset();
      if (e instanceof ApiError && e.status === 401) {
        setMe(null); // tampilkan layar login
      } else if (e instanceof ApiError && e.fields) {
        setErrors(e.fields);
        setAlert(t.fix(Object.keys(e.fields).length));
        const first = schema.sections.findIndex((s) => s.items.some((i) => e.fields![i.id]));
        if (first >= 0) setCurrent(first);
        const firstId = Object.keys(e.fields)[0];
        if (firstId) focusQuestion(firstId);
      } else {
        setErrors({ _form: submitError(e, t, lang) });
      }
    } finally {
      setSubmitting(false);
    }
  }

  const askEmail = current === 0 && settings.collectEmail && !me && !prefilling && !edit;
  const needsCaptcha = !!form.captchaSiteKey && !prefilling && !edit;
  const multiPage = schema.sections.length > 1;
  const progress = Math.round(((history.length + 1) / schema.sections.length) * 100);
  const intro = current === 0 ? form.description : section.description;

  return (
    <Shell theme={theme} lang={lang}>
      {edit && (
        <p className="flex items-center gap-2 rounded-lg bg-white px-4 py-3 text-sm shadow-sm">
          <Pencil size={16} className="text-[var(--brand)]" aria-hidden="true" /> {t.editing}
        </p>
      )}
      <TitleCard title={current === 0 ? form.title : section.title || form.title} headingRef={heading}>
        {intro && <p className="mt-3 whitespace-pre-line text-sm leading-relaxed">{intro}</p>}
        {me && (
          <p className="-mx-4 mt-4 border-t border-[var(--line)] px-4 pt-3 text-sm sm:-mx-6 sm:px-6">
            <span className="font-medium">{me.email}</span>
            {settings.collectEmail && <span className="text-[var(--muted)]">{t.emailRecorded}</span>}
          </p>
        )}
        <p className="-mx-4 mt-4 border-t border-[var(--line)] px-4 pt-3 text-sm text-[var(--danger)] sm:-mx-6 sm:px-6" aria-hidden="true">
          {t.requiredLegend}
        </p>
      </TitleCard>

      {askEmail && (
        <QuestionShell id="_email" error={errors._email}>
          <label htmlFor="email-input" className="block text-base">
            {t.email} <Required t={t} />
          </label>
          <input id="email-input" type="email" autoComplete="email" className="field mt-4 sm:w-1/2" placeholder={t.yourEmail} value={email}
            required aria-invalid={!!errors._email} aria-describedby={errors._email ? "q-_email-error" : undefined}
            onChange={(e) => setEmail(e.target.value)} />
        </QuestionShell>
      )}

      {section.items.map((it) =>
        it.type === "title" ? (
          <div key={it.id} className="overflow-hidden rounded-lg border border-[var(--line)] bg-white">
            <h2 className="bg-[var(--brand)] px-4 py-3 text-lg text-white sm:px-6">{it.title}</h2>
            {it.description && <p className="whitespace-pre-line px-4 py-4 text-sm sm:px-6">{it.description}</p>}
          </div>
        ) : (
          <QuestionShell key={it.id} id={it.id} error={errors[it.id]}>
            <fieldset aria-describedby={describedBy(it, errors[it.id])}>
              <legend className="mb-1 text-base">
                {it.title}
                {it.required && <Required t={t} />}
              </legend>
              {it.description && <p id={`q-${it.id}-desc`} className="mb-2 whitespace-pre-line text-sm text-[var(--muted)]">{it.description}</p>}
              <div className="mt-4">
                <QuestionInput slug={slug} item={it} value={answers[it.id]} onChange={(a) => setAnswer(it, a)} prefilling={prefilling} t={t}
                  a11y={{
                    "aria-invalid": errors[it.id] ? true : undefined,
                    "aria-describedby": describedBy(it, errors[it.id]),
                    "aria-required": it.required || undefined,
                  }} />
              </div>
            </fieldset>
          </QuestionShell>
        ),
      )}

      {isLast && needsCaptcha && form.captchaSiteKey && (
        <Turnstile
          ref={captchaRef}
          siteKey={form.captchaSiteKey}
          onToken={setCaptcha}
          onError={() => setErrors((e) => ({ ...e, _form: t.captchaLoadFailed }))}
        />
      )}

      {alert && (
        <p role="alert" className="flex items-center gap-2 rounded-lg border border-[var(--danger)] bg-white px-4 py-3 text-sm text-[var(--danger)]">
          <CircleAlert size={18} aria-hidden="true" /> {alert}
        </p>
      )}

      {errors._form && (
        <p role="alert" className="flex items-center gap-2 rounded-lg bg-red-50 px-4 py-3 text-sm text-[var(--danger)]">
          <CircleAlert size={18} aria-hidden="true" /> {errors._form}
        </p>
      )}

      <div className="flex flex-col-reverse gap-4 pt-2 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          {history.length > 0 && (
            <button className="btn btn-outline shadow-sm" onClick={back}>
              {t.back}
            </button>
          )}
          <button className="btn btn-primary" onClick={next} disabled={submitting}>
            {!isLast ? t.next : prefilling ? t.getLink : submitting ? t.sending : edit ? t.saveChanges : t.submit}
          </button>
          <button className="btn btn-text ml-auto sm:hidden" onClick={() => setConfirmClear(true)}>
            {t.clear}
          </button>
        </div>
        {settings.showProgress && multiPage && (
          <div className="flex flex-1 items-center gap-3 text-xs text-[var(--muted)]">
            <div
              className="h-2.5 flex-1 overflow-hidden rounded-full bg-black/10 sm:max-w-48"
              role="progressbar"
              aria-label={t.progress}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
            >
              <div className="h-full rounded-full bg-[var(--brand)] transition-[width]" style={{ width: `${progress}%` }} />
            </div>
            {t.page(history.length + 1, schema.sections.length)}
          </div>
        )}
        <button className="btn btn-text ml-auto hidden sm:inline-flex" onClick={() => setConfirmClear(true)}>
          {t.clearForm}
        </button>
      </div>

      <footer className="pb-6 pt-8 text-center text-xs text-[var(--muted)]">
        <p>{t.noPasswords}</p>
        <p className="mt-2">{t.disclaimer}</p>
        <p className="mt-4 text-xl font-medium tracking-tight text-[var(--muted)]">Formbuilder</p>
      </footer>

      <ConfirmDialog
        open={confirmClear}
        title={t.clearTitle}
        message={t.clearMessage}
        confirmLabel={t.clearForm}
        cancelLabel={t.cancel}
        onConfirm={clearForm}
        onClose={() => setConfirmClear(false)}
      />
    </Shell>
  );
}

function Shell({ children, theme, lang }: { children: ReactNode; theme: FormTheme; lang: string }) {
  return (
    <main lang={lang} className="min-h-screen px-2 py-3 sm:px-4 sm:py-6" style={themeStyle(theme)}>
      <div className="mx-auto max-w-[640px] space-y-3">
        {theme.headerImageUrl && <HeaderImage src={theme.headerImageUrl} />}
        {children}
      </div>
    </main>
  );
}

function TitleCard({
  title,
  children,
  headingRef,
}: {
  title: string;
  children?: ReactNode;
  headingRef?: React.Ref<HTMLHeadingElement>;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-[var(--line)] bg-white">
      <div className="h-2.5 bg-[var(--brand)]" />
      <div className="px-4 pb-4 pt-4 sm:px-6 sm:pb-5 sm:pt-5">
        <h1 ref={headingRef} tabIndex={-1} className="break-words text-[26px] leading-tight outline-none sm:text-[32px]">
          {title}
        </h1>
        {children}
      </div>
    </div>
  );
}

function QuestionShell({ id, error, children }: { id: string; error?: string; children: ReactNode }) {
  return (
    <div
      id={`q-${id}`}
      className={`rounded-lg border bg-white p-4 transition-colors sm:p-6 ${error ? "border-[var(--danger)]" : "border-[var(--line)]"}`}
    >
      {children}
      {error && (
        <p id={`q-${id}-error`} className="mt-4 flex items-center gap-2 text-sm text-[var(--danger)]">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
    </div>
  );
}

/** Tanda wajib: bintang untuk mata, kata "wajib" untuk pembaca layar. */
function Required({ t }: { t: RespondentText }) {
  return (
    <>
      <span aria-hidden="true" className="text-[var(--danger)]"> *</span>
      <span className="sr-only"> {t.required}</span>
    </>
  );
}

const describedBy = (it: Item, error?: string) =>
  [it.description ? `q-${it.id}-desc` : "", error ? `q-${it.id}-error` : ""].filter(Boolean).join(" ") || undefined;

/** Pesan untuk kegagalan submit selain validasi; pesan server berbahasa Indonesia. */
function submitError(e: unknown, t: RespondentText, lang: string): string {
  if (e instanceof ApiError) {
    if (e.status === 409) return t.alreadyResponded;
    if (e.status === 429) return t.tooMany;
  }
  return lang === "id" ? (e as Error).message : t.failed;
}

const choiceInput = "h-5 w-5 shrink-0 cursor-pointer accent-[var(--brand)]";

const isBlank = (a: Answer) =>
  !a.text?.trim() && a.number === undefined && !a.choices?.length && !Object.keys(a.grid ?? {}).length && !a.files?.length;

type A11y = { "aria-invalid"?: boolean; "aria-describedby"?: string; "aria-required"?: boolean };
type InputProps = {
  slug: string;
  item: Item;
  value?: Answer;
  onChange: (a: Answer) => void;
  prefilling?: boolean;
  a11y?: A11y;
  t: RespondentText;
};

function QuestionInput({ slug, item, value, onChange, prefilling, a11y, t }: InputProps) {
  const choices = value?.choices ?? [];
  switch (item.type) {
    case "short_answer": {
      const kind = item.validation?.kind;
      return <input className="field sm:w-1/2" placeholder={t.yourAnswer} aria-label={item.title} value={value?.text ?? ""} {...a11y}
        type={kind === "email" ? "email" : kind === "url" ? "url" : "text"}
        inputMode={kind === "number" ? "decimal" : undefined}
        onChange={(e) => onChange({ text: e.target.value })} />;
    }
    case "paragraph":
      return <textarea className="field resize-none [field-sizing:content]" rows={1} placeholder={t.yourAnswer} aria-label={item.title} {...a11y}
        value={value?.text ?? ""} onChange={(e) => onChange({ text: e.target.value })} />;
    case "multiple_choice":
    case "checkboxes": {
      const multi = item.type === "checkboxes";
      const toggle = (id: string) =>
        multi
          ? onChange({ ...value, choices: choices.includes(id) ? choices.filter((c) => c !== id) : [...choices, id] })
          : onChange({ ...value, choices: [id] });
      return (
        <div className="-my-1">
          {item.options?.map((o) => (
            <label key={o.id} className="flex min-h-11 cursor-pointer items-center gap-3 py-1 text-sm">
              <input type={multi ? "checkbox" : "radio"} name={item.id} className={choiceInput}
                checked={choices.includes(o.id)} onChange={() => toggle(o.id)} />
              <span className="break-words">{o.label}</span>
            </label>
          ))}
          {item.hasOther && (
            <label className="flex min-h-11 items-center gap-3 py-1 text-sm">
              <input type={multi ? "checkbox" : "radio"} name={item.id} className={choiceInput}
                checked={choices.includes(OTHER)} onChange={() => toggle(OTHER)} />
              {t.other}
              <input className="field min-w-0 flex-1" aria-label={t.otherAnswer} value={value?.other ?? ""}
                onChange={(e) =>
                  onChange({
                    ...value,
                    other: e.target.value,
                    choices: choices.includes(OTHER) ? choices : multi ? [...choices, OTHER] : [OTHER],
                  })
                } />
            </label>
          )}
          {!multi && choices.length > 0 && !item.required && (
            <div className="mt-2 flex justify-end">
              <button type="button" className="btn btn-ghost" onClick={() => onChange({})}>
                {t.clearChoice}
              </button>
            </div>
          )}
        </div>
      );
    }
    case "dropdown":
      return (
        <select className="select h-12 w-full sm:w-auto sm:min-w-56" aria-label={item.title} value={choices[0] ?? ""} {...a11y}
          onChange={(e) => onChange(e.target.value ? { choices: [e.target.value] } : {})}>
          <option value="">{t.choose}</option>
          {item.options?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      );
    case "linear_scale": {
      const min = item.scale?.min ?? 1;
      const max = item.scale?.max ?? 5;
      const nums = Array.from({ length: max - min + 1 }, (_, i) => min + i);
      return (
        <div className="text-sm">
          {(item.scale?.minLabel || item.scale?.maxLabel) && (
            <div className="mb-2 flex justify-between gap-4 text-[var(--muted)] sm:hidden">
              <span>{item.scale?.minLabel}</span>
              <span className="text-right">{item.scale?.maxLabel}</span>
            </div>
          )}
          <div className="flex items-end gap-2">
            {item.scale?.minLabel && <span className="hidden max-w-32 pb-2 text-center sm:block">{item.scale.minLabel}</span>}
            <div className="flex flex-1 justify-between overflow-x-auto">
              {nums.map((n) => (
                <label key={n} className="flex min-w-9 flex-1 cursor-pointer flex-col items-center gap-3 py-1">
                  {n}
                  <input type="radio" name={item.id} className={choiceInput}
                    checked={value?.number === n} onChange={() => onChange({ number: n })} />
                </label>
              ))}
            </div>
            {item.scale?.maxLabel && <span className="hidden max-w-32 pb-2 text-center sm:block">{item.scale.maxLabel}</span>}
          </div>
        </div>
      );
    }
    case "rating": {
      const max = item.scale?.max ?? 5;
      // Pola radiogroup ARIA: satu tombol di urutan Tab, panah kiri/kanan memindah pilihan.
      const pick = (n: number, e: React.KeyboardEvent<HTMLButtonElement>) => {
        onChange({ number: n });
        e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[n - 1]?.focus();
      };
      const selected = value?.number ?? 0;
      return (
        <div className="flex flex-wrap justify-center gap-1 sm:gap-3" role="radiogroup" aria-label={item.title} {...a11y}>
          {Array.from({ length: max }, (_, i) => i + 1).map((n) => {
            const on = value?.number !== undefined && n <= value.number;
            return (
              <button key={n} type="button" role="radio" aria-checked={value?.number === n} aria-label={t.stars(n)}
                tabIndex={n === (selected || 1) ? 0 : -1}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight" || e.key === "ArrowUp") (e.preventDefault(), pick(Math.min(max, n + 1), e));
                  else if (e.key === "ArrowLeft" || e.key === "ArrowDown") (e.preventDefault(), pick(Math.max(1, n - 1), e));
                  else if (e.key === "Home") (e.preventDefault(), pick(1, e));
                  else if (e.key === "End") (e.preventDefault(), pick(max, e));
                }}
                onClick={() => onChange({ number: n })}
                className="flex flex-col items-center gap-1 rounded p-1 text-sm text-[var(--muted)] hover:bg-black/5">
                {n}
                <Star size={32} strokeWidth={1.5} className={on ? "fill-[var(--brand)] text-[var(--brand)]" : "text-gray-400"} />
              </button>
            );
          })}
        </div>
      );
    }
    case "mc_grid":
    case "checkbox_grid": {
      const multi = item.type === "checkbox_grid";
      const grid = value?.grid ?? {};
      const set = (r: string, c: string) => {
        const cur = grid[r] ?? [];
        const nextCols = multi ? (cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]) : [c];
        onChange({ grid: { ...grid, [r]: nextCols } });
      };
      return (
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <table className="w-full border-separate border-spacing-y-1 text-center text-sm">
            <thead>
              <tr>
                <th className="sticky left-0 bg-white">
                  <span className="sr-only">{t.row}</span>
                </th>
                {item.grid?.columns.map((c) => <th key={c.id} scope="col" className="min-w-16 px-2 py-2 font-normal">{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {item.grid?.rows.map((r) => (
                <tr key={r.id} className="bg-[#f8f9fa]">
                  <th scope="row" className="sticky left-0 rounded-l bg-[#f8f9fa] px-3 py-3 text-left font-normal">{r.label}</th>
                  {item.grid?.columns.map((c, ci, cols) => (
                    <td key={c.id} className={ci === cols.length - 1 ? "rounded-r" : ""}>
                      <input type={multi ? "checkbox" : "radio"} name={`${item.id}-${r.id}`}
                        className={choiceInput} aria-label={`${r.label} ${c.label}`}
                        checked={(grid[r.id] ?? []).includes(c.id)} onChange={() => set(r.id, c.id)} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "date":
      return <input type="date" className="field w-full sm:w-56" aria-label={item.title} value={value?.text ?? ""} {...a11y} onChange={(e) => onChange({ text: e.target.value })} />;
    case "time":
      return <input type="time" className="field w-full sm:w-40" aria-label={item.title} value={value?.text ?? ""} {...a11y} onChange={(e) => onChange({ text: e.target.value })} />;
    case "file_upload":
      return prefilling ? (
        <p className="text-sm text-[var(--muted)]">{t.prefillNoFile}</p>
      ) : (
        <FileInput slug={slug} item={item} value={value} onChange={onChange} t={t} />
      );
    case "image":
      // eslint-disable-next-line @next/next/no-img-element
      return item.mediaUrl ? <img src={item.mediaUrl} alt={item.title} className="max-w-full rounded" /> : null;
    case "video":
      return item.mediaUrl ? <a href={item.mediaUrl} target="_blank" rel="noreferrer" className="break-all text-sm text-[#1a73e8] underline">{item.mediaUrl}</a> : null;
    default:
      return null;
  }
}

function FileInput({ slug, item, value, onChange, t }: InputProps) {
  const files = value?.files ?? [];
  const maxFiles = item.file?.maxFiles ?? 1;
  const maxMb = item.file?.maxSizeMb ?? 10;
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState("");

  async function add(list: FileList) {
    setError("");
    let next = files;
    for (const f of Array.from(list).slice(0, maxFiles - files.length)) {
      if (f.size > maxMb * 1024 * 1024) {
        setError(t.fileTooBig(f.name, maxMb));
        continue;
      }
      setBusy((n) => n + 1);
      try {
        const { key } = await uploadFile(`/public/forms/${encodeURIComponent(slug)}/uploads`, f, { questionId: item.id });
        next = [...next, key];
        onChange({ files: next });
      } catch (e) {
        setError(`${f.name}: ${(e as Error).message}`);
      } finally {
        setBusy((n) => n - 1);
      }
    }
  }

  return (
    <div className="space-y-2">
      {files.map((key) => (
        <div key={key} className="flex items-center gap-3 rounded-md border border-[var(--line)] px-3 py-2 text-sm">
          <FileText size={18} className="shrink-0 text-[var(--muted)]" />
          <span className="min-w-0 flex-1 truncate">{fileNameOf(key)}</span>
          <button
            type="button"
            className="icon-btn h-8 w-8"
            aria-label={t.removeFile(fileNameOf(key))}
            onClick={() => onChange({ files: files.filter((k) => k !== key) })}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      {files.length + busy < maxFiles && (
        <label className="btn btn-outline cursor-pointer text-[var(--brand)] focus-within:ring-2 focus-within:ring-[var(--focus)]">
          <Upload size={18} aria-hidden="true" /> {t.addFile}
          <input
            type="file"
            className="sr-only"
            multiple={maxFiles > 1}
            accept={item.file?.accept?.join(",")}
            onChange={(e) => {
              if (e.target.files?.length) void add(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      )}
      {busy > 0 && (
        <p className="flex items-center gap-2 text-sm text-[var(--muted)]">
          <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> {t.uploading}
        </p>
      )}
      <p className="text-xs text-[var(--muted)]">
        {t.fileLimit(maxFiles, maxMb)}
      </p>
      {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
    </div>
  );
}

/** Link untuk mengedit respons. Token ada di fragmen (#t=) sehingga tidak terkirim ke server lewat URL. */
function EditLink({ slug, responseId, token, t }: { slug: string; responseId: string; token: string; t: RespondentText }) {
  const [copied, setCopied] = useState(false);
  const url = `${location.origin}/f/${encodeURIComponent(slug)}/edit/${responseId}#t=${token}`;
  return (
    <div className="mt-5 rounded-md border border-[var(--line)] p-3 text-sm">
      <a href={url} className="inline-flex items-center gap-2 font-medium text-[#1a73e8] hover:underline">
        <Pencil size={16} aria-hidden="true" /> {t.editResponse}
      </a>
      <p className="mt-1 text-xs text-[var(--muted)]">{t.editLinkHint}</p>
      <button
        type="button"
        className="btn btn-text mt-1 h-8 px-2"
        onClick={() =>
          navigator.clipboard
            ?.writeText(url)
            .then(() => setCopied(true))
            .catch(() => setCopied(false))
        }
      >
        <Link2 size={16} aria-hidden="true" /> {copied ? t.linkCopied : t.copyEditLink}
      </button>
    </div>
  );
}
