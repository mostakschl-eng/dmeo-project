import { useRef, useState, type FormEvent } from "react";
import { IvacCenterSchema } from "@ivac/shared";
import { Calendar, FileUp, Plus, Trash2, X } from "lucide-react";
import { createClientWithPdf } from "../api";

interface AddClientModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

export function AddClientModal({ open, onClose, onCreated }: AddClientModalProps) {
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [ivacCenter, setIvacCenter] = useState<string>(IvacCenterSchema.options[0]);
  const [dateInput, setDateInput] = useState("");
  const [preferredDates, setPreferredDates] = useState<string[]>([]);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dateRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const handleDatePicked = (value: string) => {
    const trimmed = value.trim();
    if (trimmed && !preferredDates.includes(trimmed)) {
      setPreferredDates((prev) => [...prev, trimmed]);
    }
    setDateInput("");
  };

  const removeDate = (date: string) => {
    setPreferredDates((prev) => prev.filter((d) => d !== date));
  };

  const openDatePicker = () => {
    const el = dateRef.current as (HTMLInputElement & { showPicker?: () => void }) | null;
    if (!el) return;
    el.focus();
    try {
      el.showPicker?.();
    } catch {
      // fallback to native click
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (preferredDates.length === 0) {
      setError("Pick at least one preferred slot date.");
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("fullName", fullName);
      formData.append("phone", phone);
      formData.append("ivacCenter", ivacCenter);
      formData.append("preferredDates", JSON.stringify(preferredDates));
      if (pdfFile) {
        formData.append("pdf", pdfFile);
      }

      await createClientWithPdf(formData);
      setFullName("");
      setPhone("");
      setPreferredDates([]);
      setDateInput("");
      setPdfFile(null);
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save client");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">Add New Client</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Client details, IVAC center, priority dates &amp; Web File PDF
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Client Full Name *
              </label>
              <input
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. MD Rahim"
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-teal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-teal-400"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                IVAC Phone Number *
              </label>
              <input
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="017XXXXXXXX"
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-teal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-teal-400"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              IVAC Center *
            </label>
            <select
              value={ivacCenter}
              onChange={(e) => setIvacCenter(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-teal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-teal-400"
            >
              {IvacCenterSchema.options.map((center) => (
                <option key={center} value={center}>
                  {center}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Preferred Slot Dates (Click to pick 1st, 2nd, 3rd...) *
            </label>
            <div
              onClick={openDatePicker}
              className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 hover:border-teal-500 dark:border-slate-700 dark:bg-slate-950 dark:hover:border-teal-400"
            >
              <Calendar className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
              <input
                ref={dateRef}
                type="date"
                value={dateInput}
                onClick={openDatePicker}
                onChange={(e) => handleDatePicked(e.target.value)}
                className="w-full cursor-pointer bg-transparent text-sm text-slate-900 outline-none dark:text-white"
              />
            </div>
            {preferredDates.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-2">
                {preferredDates.map((d, idx) => (
                  <span
                    key={d}
                    className="inline-flex items-center gap-1.5 rounded-full border border-teal-500/30 bg-teal-500/10 px-3 py-1 text-xs font-medium text-teal-700 dark:text-teal-300"
                  >
                    <span className="text-teal-600/70 dark:text-teal-400/70">#{idx + 1}</span>
                    {d}
                    <button
                      type="button"
                      onClick={() => removeDate(d)}
                      className="text-slate-400 hover:text-rose-500"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Web File PDF (Stored for Submit)
            </label>
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-sm text-slate-600 hover:border-teal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-teal-400">
              <span className="flex items-center gap-2 truncate">
                <FileUp className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
                {pdfFile ? pdfFile.name : "Choose client PDF file..."}
              </span>
              <input
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => setPdfFile(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50 dark:bg-teal-500 dark:text-slate-950 dark:hover:bg-teal-400"
            >
              <Plus className="h-4 w-4" />
              {submitting ? "Saving..." : "Save Client"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
