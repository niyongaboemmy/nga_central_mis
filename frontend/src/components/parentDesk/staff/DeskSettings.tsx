/** A school's Parent Help Desk settings (PARENT_DESK_MANAGE) and the link + QR to share with parents. */
import React, { useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { Copy, Download, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { useToast } from "../../../contexts/ToastContext";
import { schoolDesk, type DeskSettings as Settings, type DeskTemplate } from "../../../api/parentDesk";
import { parentDeskHref } from "../../../utils/registrationSite";
import { Tip, btn, card, cx, field } from "./deskUi";

const DeskSettings: React.FC = () => {
  const { showToast } = useToast();
  const [s, setS] = useState<Settings | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    schoolDesk
      .settings()
      .then((x) => (setS(x), setForm(x)))
      .catch((e) => setFailed(e?.message || "Couldn't load the settings."));
  }, []);

  const link = parentDeskHref(s?.slug);
  const svg = useMemo(() => {
    const q = qrcode(0, "M");
    q.addData(link);
    q.make();
    return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  }, [link]);

  if (failed) return <p className="p-6 text-sm text-slate-600">{failed}</p>;
  if (!form || !s)
    return (
      <div role="status" aria-busy="true" aria-label="Loading settings" className="grid gap-4 lg:grid-cols-2">
        <div className="h-72 animate-pulse rounded-2xl bg-slate-100 dark:bg-gray-800" />
        <div className="h-72 animate-pulse rounded-2xl bg-slate-100 dark:bg-gray-800" />
      </div>
    );

  const dirty = JSON.stringify(form) !== JSON.stringify(s);
  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      const out = await schoolDesk.saveSettings({
        enabled: form.enabled,
        firstResponseHours: Number(form.firstResponseHours),
        introText: form.introText,
        smsEnabled: form.smsEnabled,
        smsMonthlyCap: Number(form.smsMonthlyCap),
      });
      setS(out);
      setForm(out);
      showToast("Settings saved", "success");
    } catch (e: any) {
      setErrors(e?.fields ?? {});
      showToast(e?.message || "Couldn't save the settings.", "error");
    } finally {
      setSaving(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      showToast("Link copied", "success");
    } catch {
      showToast("Couldn't copy the link", "error");
    }
  };
  const downloadQr = () => {
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `parent-help-desk-${s.slug ?? "school"}.svg`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("QR code downloaded", "success");
  };

  const Toggle: React.FC<{ on: boolean; set: (v: boolean) => void; label: string; disabled?: boolean }> = ({ on, set, label, disabled }) => (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => set(!on)} className={cx("relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50", on ? "bg-blue-600" : "bg-slate-300 dark:bg-gray-600")}>
      <span className={cx("absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all", on ? "left-[22px]" : "left-0.5")} />
    </button>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <section className={cx(card, "space-y-5 p-5")}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-semibold">Take concerns from parents</p>
            <p className="text-sm text-slate-500 dark:text-gray-400">When off, the program is not listed at amashuri.com/parents. Open cases stay here.</p>
          </div>
          <Toggle on={form.enabled} set={(v) => setForm({ ...form, enabled: v })} label="Take concerns from parents" />
        </div>
        <label className="block">
          <span className="text-sm font-medium">First reply within (hours)</span>
          <span className="block text-xs text-slate-500 dark:text-gray-400">Counted on school days. Child-safety cases are always 4 hours.</span>
          <input type="number" min={4} max={240} value={form.firstResponseHours} onChange={(e) => setForm({ ...form, firstResponseHours: Number(e.target.value) })} className={cx(field, "mt-1.5 w-32")} />
          {errors.firstResponseHours && <span className="mt-1 block text-xs text-red-600">{errors.firstResponseHours}</span>}
        </label>
        <label className="block">
          <span className="text-sm font-medium">Note for parents</span>
          <span className="block text-xs text-slate-500 dark:text-gray-400">Shown when a parent picks your program. Optional, up to 300 characters.</span>
          <textarea rows={2} maxLength={300} value={form.introText ?? ""} onChange={(e) => setForm({ ...form, introText: e.target.value || null })} placeholder="e.g. For fees questions, include the receipt number." className={cx(field, "mt-1.5 resize-y")} />
          {errors.introText && <span className="mt-1 block text-xs text-red-600">{errors.introText}</span>}
        </label>
        <div className="rounded-2xl border border-slate-200 p-4 dark:border-gray-700">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-medium">SMS to parents</p>
              <p className="text-sm text-slate-500 dark:text-gray-400">{s.smsAvailable ? "A short text with a link, next to every e-mail." : "Not available yet: Amashuri is choosing an SMS provider. Replies go by e-mail."}</p>
            </div>
            <Toggle on={form.smsEnabled} set={(v) => setForm({ ...form, smsEnabled: v })} label="SMS to parents" disabled={!s.smsAvailable} />
          </div>
          {s.smsAvailable && form.smsEnabled && (
            <label className="mt-3 block text-sm">
              Monthly limit (0 = none)
              <input type="number" min={0} value={form.smsMonthlyCap} onChange={(e) => setForm({ ...form, smsMonthlyCap: Number(e.target.value) })} className={cx(field, "mt-1 w-32")} />
            </label>
          )}
        </div>
        <div className="flex justify-end">
          <button type="button" className={btn.primary} disabled={!dirty || saving} onClick={() => void save()}>
            <Save className="h-4 w-4" aria-hidden /> {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </section>
      <section className={cx(card, "p-5")}>
        <p className="font-semibold">Share with parents</p>
        <p className="text-sm text-slate-500 dark:text-gray-400">Put the QR code on notices and report cards. It opens the form with your program picked.</p>
        <div className="mx-auto mt-4 w-48 rounded-2xl border border-slate-100 bg-white p-2" aria-label="QR code" dangerouslySetInnerHTML={{ __html: svg }} />
        <p className="mt-3 break-all rounded-xl bg-slate-50 px-3 py-2 text-center font-mono text-xs dark:bg-gray-900">{link}</p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <button type="button" className={btn.ghost} onClick={() => void copy()}>
            <Copy className="h-3.5 w-3.5" aria-hidden /> Copy link
          </button>
          <button type="button" className={btn.ghost} onClick={downloadQr}>
            <Download className="h-3.5 w-3.5" aria-hidden /> QR code
          </button>
        </div>
      </section>
      <SavedReplies />
    </div>
  );
};

/** The school's own saved replies, next to the built-in ones every school gets. */
const SavedReplies: React.FC = () => {
  const { showToast } = useToast();
  const [list, setList] = useState<DeskTemplate[] | null>(null);
  const [edit, setEdit] = useState<{ id: number | null; title: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    schoolDesk
      .templates()
      .then(setList)
      .catch(() => (setList([]), showToast("Couldn't load the saved replies.", "error")));
  }, [showToast]);

  const save = async () => {
    if (!edit) return;
    if (edit.title.trim().length < 2 || edit.body.trim().length < 2) return showToast("Give the reply a name and a text.", "error");
    setBusy(true);
    try {
      const body = { title: edit.title.trim(), body: edit.body.trim() };
      setList(edit.id ? await schoolDesk.updateTemplate(edit.id, body) : await schoolDesk.createTemplate(body));
      setEdit(null);
      showToast("Saved reply saved", "success");
    } catch (e: any) {
      showToast(e?.message || "Couldn't save it.", "error");
    } finally {
      setBusy(false);
    }
  };
  const remove = async (t: DeskTemplate) => {
    if (!window.confirm(`Delete the saved reply “${t.title}”?`)) return;
    try {
      setList(await schoolDesk.deleteTemplate(Number(t.id)));
      showToast("Saved reply deleted", "success");
    } catch (e: any) {
      showToast(e?.message || "Couldn't delete it.", "error");
    }
  };

  return (
    <section className={cx(card, "p-5 lg:col-span-2")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold">Saved replies</p>
          <p className="text-sm text-slate-500 dark:text-gray-400">
            Ready answers staff can insert and edit. Use {"{parent}"}, {"{children}"}, {"{reference}"} and {"{school}"} (the program's name): they are filled in for each case.
          </p>
        </div>
        <button type="button" className={btn.ghost} onClick={() => setEdit({ id: null, title: "", body: "" })}>
          <Plus className="h-4 w-4" aria-hidden /> New saved reply
        </button>
      </div>
      {edit && (
        <div className="mt-4 space-y-2 rounded-2xl border border-blue-200 p-3 dark:border-blue-500/30">
          <input value={edit.title} maxLength={80} onChange={(e) => setEdit({ ...edit, title: e.target.value })} placeholder="Name, e.g. Fees: receipt needed" aria-label="Name" className={field} />
          <textarea value={edit.body} maxLength={2000} rows={4} onChange={(e) => setEdit({ ...edit, body: e.target.value })} placeholder="Dear {parent}, …" aria-label="Text" className={cx(field, "resize-y")} />
          <div className="flex justify-end gap-2">
            <button type="button" className={btn.ghost} onClick={() => setEdit(null)}>
              Cancel
            </button>
            <button type="button" className={btn.primary} disabled={busy} onClick={() => void save()}>
              <Save className="h-4 w-4" aria-hidden /> {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      )}
      {list === null ? (
        <div className="mt-4 space-y-2" role="status" aria-busy="true" aria-label="Loading saved replies">
          <div className="h-12 animate-pulse rounded-2xl bg-slate-100 dark:bg-gray-800" />
          <div className="h-12 animate-pulse rounded-2xl bg-slate-100 dark:bg-gray-800" />
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-slate-100 dark:divide-gray-800">
          {list.map((t) => (
            <li key={t.id} className="flex items-start gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-sm font-medium">
                  {t.title}
                  {t.builtIn && <span className="rounded-full bg-slate-100 px-1.5 text-[10px] font-semibold text-slate-500 dark:bg-gray-800 dark:text-gray-400">Built in</span>}
                </p>
                <p className="line-clamp-2 text-xs text-slate-500 dark:text-gray-400">{t.body}</p>
              </div>
              {!t.builtIn && (
                <span className="flex shrink-0 gap-0.5">
                  <Tip label="Edit" align="end">
                  <button type="button" className={btn.icon} aria-label={`Edit ${t.title}`} onClick={() => setEdit({ id: Number(t.id), title: t.title, body: t.body })}>
                    <Pencil className="h-4 w-4" aria-hidden />
                  </button>
                  </Tip>
                  <Tip label="Delete" align="end">
                  <button type="button" className={btn.icon} aria-label={`Delete ${t.title}`} onClick={() => void remove(t)}>
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                  </Tip>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export default DeskSettings;
