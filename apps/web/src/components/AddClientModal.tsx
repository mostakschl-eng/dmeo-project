import { useMemo, useState, type FormEvent } from "react";
import type { DeviceKeyRecord } from "@ivac/shared";
import { FileUp, KeyRound, Plus, Trash2, X } from "lucide-react";
import { createClientWithPdf, generateDeviceKey } from "../api";

interface AddClientModalProps {
  open: boolean;
  keys: DeviceKeyRecord[];
  onClose: () => void;
  onCreated: () => void;
}

function normalizePhoneClient(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("880") && digits.length >= 13) {
    return digits.slice(2);
  }
  return digits;
}

export function AddClientModal({ open, keys, onClose, onCreated }: AddClientModalProps) {
  const [selectedKeyId, setSelectedKeyId] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [ivacPassword, setIvacPassword] = useState("");
  const [slotMode, setSlotMode] = useState<"auto" | "preferred">("auto");
  const [dateInput, setDateInput] = useState("");
  const [preferredDates, setPreferredDates] = useState<string[]>([]);
  const [autoGenerateKey, setAutoGenerateKey] = useState(true);
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const matchedKey = useMemo(() => {
    const norm = normalizePhoneClient(phone);
    if (!norm) return null;
    return keys.find((k) => k.phoneNormalized === norm) ?? null;
  }, [keys, phone]);

  if (!open) return null;

  const handleSelectKey = (keyIdStr: string) => {
    setSelectedKeyId(keyIdStr);
    const chosen = keys.find((k) => String(k.id) === keyIdStr);
    if (chosen) {
      setPhone(chosen.phone);
      if (!fullName.trim() && chosen.label.trim()) {
        setFullName(chosen.label.trim());
      }
    }
  };

  const handleFilesSelected = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setPdfFiles((prev) => [...prev, ...Array.from(files)]);
  };

  const removePdfAt = (idx: number) => {
    setPdfFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!ivacPassword.trim()) {
      setError("IVAC password is required.");
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("fullName", fullName);
      formData.append("phone", phone);
      formData.append("ivacPassword", ivacPassword);
      formData.append("slotMode", slotMode);
      formData.append("preferredDates", JSON.stringify(slotMode === "preferred" ? preferredDates : []));
      for (const file of pdfFiles) {
        formData.append("pdf", file);
      }

      await createClientWithPdf(formData);
      if (!matchedKey && autoGenerateKey && phone.trim().length >= 6) {
        await generateDeviceKey(phone.trim(), fullName.trim());
      }
      setSelectedKeyId("");
      setFullName("");
      setPhone("");
      setIvacPassword("");
      setSlotMode("auto");
      setDateInput("");
      setPreferredDates([]);
      setAutoGenerateKey(true);
      setPdfFiles([]);
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save client");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Add Client</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              IVAC login &amp; PDFs (Mission, Center &amp; Slot are auto-detected)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {keys.length > 0 && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Select Existing Device Key (Optional)
              </label>
              <select
                value={selectedKeyId}
                onChange={(e) => handleSelectKey(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-teal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-teal-400"
              >
                <option value="">— Choose a generated key or enter phone below —</option>
                {keys.map((k) => (
                  <option key={k.id} value={String(k.id)}>
                    {k.pairKey} — {k.phone}
                    {k.label ? ` (${k.label})` : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Client Name *
            </label>
            <input
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. MD Rahim"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-teal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-teal-400"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              IVAC Mobile Number *
            </label>
            <input
              required
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setSelectedKeyId("");
              }}
              placeholder="017XXXXXXXX"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-teal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-teal-400"
            />
            {matchedKey ? (
              <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-teal-600 dark:text-teal-400">
                <KeyRound className="h-3.5 w-3.5" />
                Linked to Device Key: <span className="font-mono font-bold">{matchedKey.pairKey}</span>
              </p>
            ) : (
              <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={autoGenerateKey}
                  onChange={(e) => setAutoGenerateKey(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                Auto-generate &amp; save Device Key for this phone
              </label>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              IVAC Password *
            </label>
            <input
              required
              type="password"
              value={ivacPassword}
              onChange={(e) => setIvacPassword(e.target.value)}
              placeholder="Required for portal login"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-teal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-teal-400"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Slot Date Mode
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSlotMode("auto")}
                className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  slotMode === "auto"
                    ? "border-teal-500 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                    : "border-slate-300 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-400"
                }`}
              >
                Auto (First Available)
              </button>
              <button
                type="button"
                onClick={() => setSlotMode("preferred")}
                className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  slotMode === "preferred"
                    ? "border-teal-500 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                    : "border-slate-300 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-400"
                }`}
              >
                Select Dates (Multiple)
              </button>
            </div>
            {slotMode === "preferred" && (
              <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex gap-2">
                  <input
                    type="date"
                    value={dateInput}
                    onChange={(e) => setDateInput(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-teal-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const d = dateInput.trim();
                      if (d && !preferredDates.includes(d)) {
                        setPreferredDates((prev) => [...prev, d]);
                        setDateInput("");
                      }
                    }}
                    className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-500 dark:bg-teal-500 dark:text-slate-950"
                  >
                    Add Date
                  </button>
                </div>
                {preferredDates.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {preferredDates.map((d) => (
                      <span
                        key={d}
                        className="inline-flex items-center gap-1 rounded-md border border-teal-500/30 bg-teal-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-teal-700 dark:text-teal-300"
                      >
                        {d}
                        <button
                          type="button"
                          onClick={() => setPreferredDates((prev) => prev.filter((item) => item !== d))}
                          className="text-teal-600 hover:text-rose-500 dark:text-teal-300"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    Add 1 or more preferred dates in priority order.
                  </p>
                )}
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Web File PDFs (1 or multiple)
            </label>
            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 hover:border-teal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-teal-400">
              <span className="flex items-center gap-2 truncate">
                <FileUp className="h-4 w-4 shrink-0 text-slate-500" />
                {pdfFiles.length > 0
                  ? `${pdfFiles.length} PDF(s) attached — click to add more`
                  : "Select 1 or multiple PDF files..."}
              </span>
              <input
                type="file"
                multiple
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => handleFilesSelected(e.target.files)}
              />
            </label>
            {pdfFiles.length > 0 && (
              <div className="mt-2 space-y-1">
                {pdfFiles.map((file, idx) => (
                  <div
                    key={`${file.name}-${idx}`}
                    className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs dark:border-slate-800 dark:bg-slate-950"
                  >
                    <span className="truncate text-slate-700 dark:text-slate-300">
                      {idx + 1}. {file.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => removePdfAt(idx)}
                      className="ml-2 text-slate-400 hover:text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-500 disabled:opacity-50 dark:bg-teal-500 dark:text-slate-950 dark:hover:bg-teal-400"
            >
              <Plus className="h-3.5 w-3.5" />
              {submitting ? "Saving..." : "Save Client"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
