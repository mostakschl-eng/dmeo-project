import { useEffect, useMemo, useState } from "react";
import type { ClientRecord, ClientStatus, DashboardSummary, DeviceKeyRecord } from "@ivac/shared";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  KeyRound,
  Lock,
  MessageSquare,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Smartphone,
  Square,
  StepForward,
  Sun,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import {
  continueClientSession,
  deleteAllDeviceKeys,
  deleteClient,
  deleteDeviceKey,
  fetchClientPassword,
  fetchClients,
  fetchDeviceKeys,
  pauseClientSession,
  restartClientSession,
  startBatch,
  startClientSession,
  stopClientSession,
  submitManualOtp,
  updateClientStatus,
  uploadClientPdfs,
} from "./api";
import { AddClientModal } from "./components/AddClientModal";
import { GenerateKeyModal } from "./components/GenerateKeyModal";
import { SmsDrawer } from "./components/SmsDrawer";
import { parseManualOtp } from "./manual-otp";

const STATUS_META: Record<ClientStatus, { label: string; classes: string }> = {
  created: {
    label: "Created",
    classes:
      "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  },
  logging_in: {
    label: "Logging in",
    classes:
      "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300",
  },
  waiting_otp: {
    label: "Waiting OTP",
    classes:
      "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300",
  },
  logged_in: {
    label: "Logged in",
    classes:
      "border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-500/30 dark:bg-teal-500/15 dark:text-teal-300",
  },
  selecting_slot: {
    label: "Selecting slot",
    classes:
      "border-cyan-200 bg-cyan-50 text-cyan-700 dark:border-cyan-500/30 dark:bg-cyan-500/15 dark:text-cyan-300",
  },
  manual_action: {
    label: "Manual action",
    classes:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300",
  },
  completed: {
    label: "Completed",
    classes:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300",
  },
  stopped: {
    label: "Stopped",
    classes:
      "border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400",
  },
  failed: {
    label: "Failed",
    classes:
      "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300",
  },
};

const EMPTY_SUMMARY: DashboardSummary = {
  totalClients: 0,
  loggedIn: 0,
  pending: 0,
  manualAction: 0,
  completed: 0,
  appOnline: 0,
};

function formatShortDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatLastUpdate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function normalizePhoneKey(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("880") && digits.length >= 13) {
    return digits.slice(2);
  }
  return digits;
}

export function App() {
  const [activeTab, setActiveTab] = useState<"automation" | "keys">("automation");
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [summary, setSummary] = useState<DashboardSummary>(EMPTY_SUMMARY);
  const [keys, setKeys] = useState<DeviceKeyRecord[]>([]);
  const [supabaseEnabled, setSupabaseEnabled] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "online" | "manual" | "completed">(
    "all",
  );
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [generateKeyOpen, setGenerateKeyOpen] = useState(false);
  const [smsClient, setSmsClient] = useState<ClientRecord | null>(null);
  const [copiedOtpId, setCopiedOtpId] = useState<number | null>(null);
  const [copiedPassId, setCopiedPassId] = useState<number | null>(null);
  const [copiedKeyId, setCopiedKeyId] = useState<number | null>(null);
  const [manualOtpMap, setManualOtpMap] = useState<Record<number, string>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem("ivac-theme") !== "light";
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add("dark");
      localStorage.setItem("ivac-theme", "dark");
    } else {
      root.classList.remove("dark");
      localStorage.setItem("ivac-theme", "light");
    }
  }, [darkMode]);

  const loadData = async () => {
    try {
      const data = await fetchClients();
      setClients(data.clients);
      setSummary(data.summary);
    } catch {
      // ignore transient error
    }
  };

  const loadKeys = async () => {
    try {
      const data = await fetchDeviceKeys();
      setKeys(data.keys);
      setSupabaseEnabled(data.supabaseEnabled);
    } catch {
      // ignore transient error
    }
  };

  useEffect(() => {
    void loadData();
    void loadKeys();

    const events = new EventSource("/api/events");
    events.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data);
        if (parsed.type === "otp_received") {
          setToast(`OTP ${parsed.otp} saved for ${parsed.phone}`);
          setTimeout(() => setToast(null), 5000);
        } else if (parsed.type === "manual_action_required") {
          setToast(`Manual action needed for ${parsed.phone}`);
          setTimeout(() => setToast(null), 6000);
        } else if (parsed.type === "keys_updated") {
          void loadKeys();
          return;
        }
      } catch {
        // ignore
      }
      void loadData();
    };

    return () => events.close();
  }, []);

  const keyByPhone = useMemo(() => {
    const map = new Map<string, DeviceKeyRecord>();
    for (const k of keys) {
      map.set(k.phoneNormalized, k);
    }
    return map;
  }, [keys]);

  const filteredClients = useMemo(() => {
    return clients.filter((c) => {
      if (statusFilter === "online" && !c.appOnline) return false;
      if (statusFilter === "manual" && c.status !== "manual_action") return false;
      if (statusFilter === "completed" && c.status !== "completed") return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      const linkedKey = keyByPhone.get(normalizePhoneKey(c.phone));
      return (
        c.phone.toLowerCase().includes(q) ||
        c.fullName.toLowerCase().includes(q) ||
        (linkedKey?.pairKey.toLowerCase().includes(q) ?? false)
      );
    });
  }, [clients, keyByPhone, search, statusFilter]);

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === filteredClients.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredClients.map((c) => c.id));
    }
  };

  const copyOtp = (client: ClientRecord) => {
    if (!client.latestOtp) return;
    void navigator.clipboard.writeText(client.latestOtp);
    setCopiedOtpId(client.id);
    setTimeout(() => setCopiedOtpId(null), 1500);
  };

  const submitOtpDraft = async (clientId: number) => {
    const digits = manualOtpMap[clientId] ?? "";
    if (!/^\d{4,8}$/.test(digits)) {
      setToast("Enter a 4 to 8 digit OTP");
      setTimeout(() => setToast(null), 4000);
      return;
    }
    try {
      await submitManualOtp(clientId, digits);
      setManualOtpMap((prev) => {
        const next = { ...prev };
        delete next[clientId];
        return next;
      });
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Failed to submit OTP");
      setTimeout(() => setToast(null), 4000);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
      <div className="w-full space-y-5 px-4 py-6 sm:px-6">
        {/* Top Bar */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3.5">
            <img
              src="/logo.svg"
              alt="IVAC OTP Logo"
              className="h-11 w-11 shrink-0 rounded-xl shadow-xs"
            />
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                IVAC Slot &amp; OTP Control
              </h1>
              <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                Manage client slots, PDFs, and live or manual OTPs in one place
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-xs hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              title="Toggle Light / Dark Mode"
            >
              {darkMode ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-slate-600" />
              )}
              {darkMode ? "Light" : "Dark"}
            </button>
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => startBatch(selectedIds)}
                className="inline-flex items-center gap-2 rounded-xl border border-teal-500/40 bg-teal-500/15 px-4 py-2 text-sm font-semibold text-teal-700 hover:bg-teal-500/25 dark:text-teal-300"
              >
                <Play className="h-4 w-4" />
                Run Batch ({selectedIds.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setGenerateKeyOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-teal-500/40 bg-teal-500/10 px-3.5 py-2 text-sm font-semibold text-teal-700 hover:bg-teal-500/20 dark:text-teal-300"
              title="Generate Android pairing key"
            >
              <KeyRound className="h-4 w-4" />
              Generate Key
            </button>
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-teal-500 dark:bg-teal-500 dark:text-slate-950 dark:hover:bg-teal-400"
            >
              <Plus className="h-4 w-4" />
              Add Client
            </button>
          </div>
        </header>

        {/* Top Navigation Tabs */}
        <nav className="flex items-center gap-2 border-b border-slate-200 pb-2 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab("automation")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
              activeTab === "automation"
                ? "bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950"
                : "text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <Play className="h-4 w-4" />
            Automation
            <span className="rounded-full bg-black/15 px-2 py-0.5 text-xs dark:bg-black/25">
              {clients.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab("keys");
              void loadKeys();
            }}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
              activeTab === "keys"
                ? "bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950"
                : "text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <KeyRound className="h-4 w-4" />
            Keys
            <span className="rounded-full bg-black/15 px-2 py-0.5 text-xs dark:bg-black/25">
              {keys.length}
            </span>
          </button>
        </nav>

        {toast && (
          <div className="rounded-xl border border-teal-500/40 bg-teal-500/15 px-4 py-3 text-sm font-medium text-teal-800 dark:text-teal-200">
            {toast}
          </div>
        )}

        {activeTab === "keys" ? (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900/80">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Device Pairing Keys
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {supabaseEnabled
                    ? "Synced with Supabase. Only phones with a valid Phone + Key can connect and forward OTPs."
                    : "Local SQLite mode (set SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY in .env to sync keys to Supabase)."}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setGenerateKeyOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-500 dark:bg-teal-500 dark:text-slate-950"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Generate Key
                </button>
                {keys.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm("Remove ALL device keys? Connected phones will be blocked immediately.")) {
                        void deleteAllDeviceKeys().then(() => {
                          setToast("All device keys removed");
                          setTimeout(() => setToast(null), 4000);
                        });
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove All Keys
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/80">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Phone</th>
                      <th className="px-4 py-3">Pair Key</th>
                      <th className="px-4 py-3">Label</th>
                      <th className="px-4 py-3">Bound Device</th>
                      <th className="px-4 py-3">Updated</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {keys.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-500">
                          No pairing keys generated yet. Click <strong>Generate Key</strong> to authorize an Android phone.
                        </td>
                      </tr>
                    ) : (
                      keys.map((k) => (
                        <tr key={k.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">
                            {k.phone}
                          </td>
                          <td className="px-4 py-3">
                            <div className="inline-flex items-center gap-2 rounded-lg border border-teal-500/30 bg-teal-500/10 px-2.5 py-1 font-mono text-xs font-bold text-teal-700 dark:text-teal-300">
                              {k.pairKey}
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard.writeText(k.pairKey);
                                  setCopiedKeyId(k.id);
                                  setTimeout(() => setCopiedKeyId(null), 1500);
                                }}
                                title="Copy key"
                                className="text-teal-700 hover:text-teal-900 dark:text-teal-300 dark:hover:text-white"
                              >
                                {copiedKeyId === k.id ? (
                                  <Check className="h-3.5 w-3.5" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                            {k.label || "—"}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {k.deviceId ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                                Paired ({k.deviceId.slice(0, 8)}…)
                              </span>
                            ) : (
                              <span className="text-slate-400">Waiting for phone</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-500">
                            {formatLastUpdate(k.updatedAt)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => void deleteDeviceKey(k.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-400 dark:hover:bg-rose-500/20"
                              title="Revoke and remove key"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Remove
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        ) : (
          <>

        {/* KPI Cards */}
        <section className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          <KpiCard
            title="Total clients"
            value={summary.totalClients}
            subtitle="All applications"
            icon={<Users className="h-4 w-4 text-slate-600 dark:text-slate-300" />}
          />
          <KpiCard
            title="App online"
            value={summary.appOnline}
            subtitle="Phone connected"
            icon={<Smartphone className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />}
          />
          <KpiCard
            title="Waiting OTP"
            value={summary.pending}
            subtitle="Pending login or OTP"
            icon={<Clock className="h-4 w-4 text-violet-600 dark:text-violet-400" />}
          />
          <KpiCard
            title="Manual action"
            value={summary.manualAction}
            subtitle="CAPTCHA / payment"
            icon={<AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />}
          />
          <KpiCard
            title="Completed"
            value={summary.completed}
            subtitle="Slots confirmed"
            icon={<CheckCircle2 className="h-4 w-4 text-teal-600 dark:text-teal-400" />}
          />
        </section>

        {/* Unified Applications Card */}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/70">
          {/* Card Toolbar */}
          <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Client Applications
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {filteredClients.length} shown
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, phone, or key..."
                  className="w-60 rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-teal-500 dark:border-slate-800 dark:bg-slate-950 dark:text-white dark:focus:border-teal-400"
                />
              </div>

              <div className="flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
                {(
                  [
                    ["all", "All"],
                    ["online", "Online"],
                    ["manual", "Manual"],
                    ["completed", "Done"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStatusFilter(key)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      statusFilter === key
                        ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white"
                        : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Clean Single-Row Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-400">
                <tr>
                  <th className="w-9 px-3 py-3">
                    <input
                      type="checkbox"
                      checked={
                        filteredClients.length > 0 &&
                        selectedIds.length === filteredClients.length
                      }
                      onChange={toggleSelectAll}
                      className="rounded border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900"
                    />
                  </th>
                  <th className="px-3 py-3">Client</th>
                  <th className="px-3 py-3">PDFs &amp; Slot</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Updated</th>
                  <th className="px-3 py-3">OTP</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredClients.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-12 text-center text-sm text-slate-500 dark:text-slate-400"
                    >
                      No matching clients found.
                    </td>
                  </tr>
                ) : (
                  filteredClients.map((client) => {
                    const meta = STATUS_META[client.status];
                    const linkedKey = keyByPhone.get(normalizePhoneKey(client.phone));
                    const isRunning =
                      client.status === "logging_in" ||
                      client.status === "waiting_otp" ||
                      client.status === "logged_in" ||
                      client.status === "selecting_slot";
                    const isPaused = client.status === "manual_action";
                    const isActiveSession = isRunning || isPaused;
                    const waitingOtp = client.status === "waiting_otp";

                    return (
                      <tr
                        key={client.id}
                        className="transition-colors hover:bg-slate-50/90 dark:hover:bg-slate-900"
                      >
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(client.id)}
                            onChange={() => toggleSelect(client.id)}
                            className="rounded border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900"
                          />
                        </td>

                        {/* Client */}
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                              #{client.id}
                            </div>
                            <div className="min-w-0">
                              <div className="whitespace-nowrap font-semibold text-slate-900 dark:text-white">
                                {client.fullName}
                              </div>
                              <div className="flex items-center gap-2 text-xs">
                                <span className="font-mono text-slate-500 dark:text-slate-400">
                                  {client.phone}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 whitespace-nowrap font-medium ${
                                    client.appOnline
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-slate-400 dark:text-slate-500"
                                  }`}
                                >
                                  <span
                                    className={`h-1.5 w-1.5 rounded-full ${
                                      client.appOnline
                                        ? "bg-emerald-500 dark:bg-emerald-400"
                                        : "bg-slate-400 dark:bg-slate-600"
                                    }`}
                                  />
                                  {client.appOnline ? "Online" : "Offline"}
                                </span>
                                {linkedKey && (
                                  <span
                                    title="Device Pair Key"
                                    className="inline-flex items-center gap-1 rounded bg-teal-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-teal-700 dark:text-teal-300"
                                  >
                                    <KeyRound className="h-2.5 w-2.5" />
                                    {linkedKey.pairKey}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* PDFs & Slot */}
                        <td className="px-3 py-3">
                          <div className="whitespace-nowrap text-xs font-medium text-slate-700 dark:text-slate-300">
                            {client.pdfs.length > 0
                              ? `${client.pdfs.length} PDF attached`
                              : "No PDF"}
                          </div>
                          <div className="mt-1 flex flex-nowrap items-center gap-1.5">
                            <span className="whitespace-nowrap rounded-md bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-700 dark:bg-teal-500/15 dark:text-teal-300">
                              {client.selectedDate
                                ? `Booked: ${formatShortDate(client.selectedDate)}`
                                : "Auto-pick"}
                            </span>
                          </div>
                        </td>

                        {/* Status & Live Step */}
                        <td className="max-w-[230px] px-3 py-3">
                          <span
                            className={`inline-block whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-semibold ${meta.classes}`}
                          >
                            {meta.label}
                          </span>
                          {client.statusNote && (
                            <div
                              className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400"
                              title={client.statusNote}
                            >
                              {client.statusNote}
                            </div>
                          )}
                        </td>

                        {/* Last Update */}
                        <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-500 dark:text-slate-400">
                          {formatLastUpdate(client.updatedAt)}
                        </td>

                        {/* OTP from the app or entered manually */}
                        <td className="px-3 py-3">
                          {waitingOtp && !client.latestOtp ? (
                            <input
                              value={manualOtpMap[client.id] ?? ""}
                              onChange={(e) => {
                                const digits = e.target.value;
                                if (/^\d{0,8}$/.test(digits)) {
                                  setManualOtpMap((prev) => ({ ...prev, [client.id]: digits }));
                                }
                              }}
                              onPaste={(e) => {
                                e.preventDefault();
                                const digits = parseManualOtp(e.clipboardData.getData("text"));
                                if (digits === null) {
                                  setToast("No single OTP found in the pasted text");
                                  setTimeout(() => setToast(null), 4000);
                                  return;
                                }
                                setManualOtpMap((prev) => ({ ...prev, [client.id]: digits }));
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && !e.repeat) {
                                  e.preventDefault();
                                  void submitOtpDraft(client.id);
                                }
                              }}
                              aria-label="Enter OTP, then press Enter to submit"
                              placeholder="OTP, then Enter"
                              inputMode="numeric"
                              maxLength={8}
                              className="w-28 rounded-lg border border-violet-300 bg-violet-50/60 px-2.5 py-1 font-mono text-xs text-slate-900 outline-none focus:border-teal-500 dark:border-violet-500/40 dark:bg-slate-950 dark:text-white dark:focus:border-teal-400"
                            />
                          ) : client.latestOtp ? (
                            <button
                              type="button"
                              onClick={() => copyOtp(client)}
                              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-teal-500/30 bg-teal-500/10 px-2.5 py-1 font-mono text-xs font-bold text-teal-700 hover:bg-teal-500/20 dark:text-teal-300"
                              title="Click to copy OTP"
                            >
                              {client.latestOtp}
                              {copiedOtpId === client.id ? (
                                <Check className="h-3 w-3" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400 dark:text-slate-600">—</span>
                          )}
                        </td>

                        {/* Actions (compact, zero-overflow controls) */}
                        <td className="px-3 py-3">
                          <div className="flex flex-nowrap items-center justify-end gap-1">
                            {!isActiveSession && (
                              <ActionButton
                                label="Start"
                                primary
                                icon={<Play className="h-3.5 w-3.5" />}
                                onClick={() => startClientSession(client.id)}
                              />
                            )}
                            {isPaused && (
                              <ActionButton
                                label="Resume"
                                primary
                                icon={<StepForward className="h-3.5 w-3.5" />}
                                onClick={() => continueClientSession(client.id)}
                              />
                            )}
                            {isRunning && (
                              <ActionButton
                                label="Pause"
                                icon={<Pause className="h-3.5 w-3.5" />}
                                onClick={() => pauseClientSession(client.id)}
                              />
                            )}
                            {isActiveSession && (
                              <>
                                <IconButton
                                  title="Stop session"
                                  icon={<Square className="h-3.5 w-3.5" />}
                                  onClick={() => stopClientSession(client.id)}
                                />
                                <IconButton
                                  title="Restart session"
                                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                                  onClick={() => restartClientSession(client.id)}
                                />
                              </>
                            )}

                            {client.hasPassword && (
                              <IconButton
                                title="Copy IVAC password"
                                icon={
                                  copiedPassId === client.id ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                                  ) : (
                                    <Lock className="h-3.5 w-3.5" />
                                  )
                                }
                                onClick={() => {
                                  void fetchClientPassword(client.id).then((pw) => {
                                    void navigator.clipboard.writeText(pw);
                                    setCopiedPassId(client.id);
                                    setToast(`Password copied for ${client.fullName}`);
                                    setTimeout(() => setCopiedPassId(null), 1500);
                                    setTimeout(() => setToast(null), 2500);
                                  });
                                }}
                              />
                            )}

                            <IconButton
                              title="View SMS logs"
                              icon={<MessageSquare className="h-3.5 w-3.5" />}
                              onClick={() => setSmsClient(client)}
                            />

                            {client.pdfs.length > 0 && (
                              <a
                                href={`/api/clients/${client.id}/pdfs/${client.pdfs[client.pdfs.length - 1].id}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                                title={client.pdfs.map((p) => p.originalName).join(", ")}
                              >
                                <FileText className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                                {client.pdfs.length}
                              </a>
                            )}
                            <label
                              className="inline-flex cursor-pointer items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-1.5 text-slate-600 hover:border-teal-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                              title="Upload PDF(s)"
                            >
                              <Upload className="h-3.5 w-3.5" />
                              <input
                                type="file"
                                multiple
                                accept="application/pdf,.pdf"
                                className="hidden"
                                onChange={(e) => {
                                  const files = e.target.files ? Array.from(e.target.files) : [];
                                  if (files.length > 0) void uploadClientPdfs(client.id, files);
                                  e.target.value = "";
                                }}
                              />
                            </label>

                            {client.status !== "completed" && (
                              <IconButton
                                title="Mark completed"
                                icon={<Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />}
                                onClick={() =>
                                  updateClientStatus(client.id, "completed", "Slot confirmed")
                                }
                              />
                            )}

                            <button
                              type="button"
                              onClick={() => deleteClient(client.id)}
                              className="inline-flex items-center justify-center rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-400 dark:hover:bg-rose-500/20"
                              title="Delete client"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
          </>
        )}
      </div>

      <AddClientModal
        open={addOpen}
        keys={keys}
        onClose={() => setAddOpen(false)}
        onCreated={() => {
          void loadData();
          void loadKeys();
        }}
      />

      <GenerateKeyModal
        open={generateKeyOpen}
        onClose={() => setGenerateKeyOpen(false)}
        onGenerated={() => {
          void loadKeys();
        }}
      />

      <SmsDrawer client={smsClient} onClose={() => setSmsClient(null)} />
    </div>
  );
}

function KpiCard({
  title,
  value,
  subtitle,
  icon,
}: {
  title: string;
  value: number;
  subtitle: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900/80">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{title}</span>
        <div className="rounded-lg bg-slate-100 p-1.5 dark:bg-slate-800">{icon}</div>
      </div>
      <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">{value}</div>
      <div className="mt-0.5 text-xs text-slate-500">{subtitle}</div>
    </div>
  );
}

function IconButton({
  title,
  icon,
  onClick,
}: {
  title: string;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
    >
      {icon}
    </button>
  );
}

function ActionButton({
  label,
  icon,
  primary = false,
  onClick,
}: {
  label: string;
  icon?: React.ReactNode;
  primary?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        primary
          ? "inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-teal-500 dark:text-slate-950 dark:hover:bg-teal-400"
          : "inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
      }
    >
      {icon}
      {label}
    </button>
  );
}
