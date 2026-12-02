import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Check,
  Clock,
  Copy,
  FileText,
  KeyRound,
  Lock,
  MessageSquare,
  Play,
  Plus,
  Search,
  Smartphone,
  Square,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import {
  createClientWithPdfs,
  deleteAllDeviceKeys,
  deleteClient,
  deleteDeviceKey,
  fetchDashboardData,
  fetchDeviceKeys,
  fetchSmsLogs,
  generateDeviceKey,
  getClientPassword,
  getSupabaseClient,
  normalizePhone,
  openPdfInTab,
  submitManualOtp,
  updateClientStatus,
  uploadClientPdfs,
} from "./supabaseClient";
import type {
  ClientRecord,
  ClientStatus,
  DashboardSummary,
  DeviceKeyRecord,
  SlotMode,
  SmsLogRecord,
} from "./types";

const STATUS_BADGE: Record<ClientStatus, string> = {
  created: "border-slate-200 bg-slate-100 text-slate-700",
  logging_in: "border-sky-200 bg-sky-50 text-sky-700",
  waiting_otp: "border-violet-200 bg-violet-50 text-violet-700",
  logged_in: "border-teal-200 bg-teal-50 text-teal-700",
  selecting_slot: "border-cyan-200 bg-cyan-50 text-cyan-700",
  manual_action: "border-amber-200 bg-amber-50 text-amber-700",
  completed: "border-emerald-200 bg-emerald-50 text-emerald-700",
  stopped: "border-slate-200 bg-slate-100 text-slate-500",
  failed: "border-rose-200 bg-rose-50 text-rose-700",
};

const EMPTY_SUMMARY: DashboardSummary = {
  totalClients: 0,
  loggedIn: 0,
  pending: 0,
  manualAction: 0,
  completed: 0,
  appOnline: 0,
};

export function App() {
  const [activeTab, setActiveTab] = useState<"automation" | "keys">("automation");
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [summary, setSummary] = useState<DashboardSummary>(EMPTY_SUMMARY);
  const [keys, setKeys] = useState<DeviceKeyRecord[]>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "online" | "manual" | "completed">("all");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [manualOtpMap, setManualOtpMap] = useState<Record<number, string>>({});

  const [addOpen, setAddOpen] = useState(false);
  const [generateKeyOpen, setGenerateKeyOpen] = useState(false);
  const [smsClient, setSmsClient] = useState<ClientRecord | null>(null);
  const [smsLogs, setSmsLogs] = useState<SmsLogRecord[]>([]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const refreshAll = async () => {
    try {
      const [dash, keyRows] = await Promise.all([fetchDashboardData(), fetchDeviceKeys()]);
      setClients(dash.clients);
      setSummary(dash.summary);
      setKeys(keyRows);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load Supabase data");
    }
  };

  useEffect(() => {
    let active = true;
    let channel: ReturnType<Awaited<ReturnType<typeof getSupabaseClient>>["channel"]> | null = null;

    const init = async () => {
      if (!active) return;
      await refreshAll();
      try {
        const sb = await getSupabaseClient();
        channel = sb
          .channel("ext-realtime")
          .on("postgres_changes", { event: "*", schema: "public", table: "clients" }, () => {
            void refreshAll();
          })
          .on("postgres_changes", { event: "*", schema: "public", table: "device_keys" }, () => {
            void refreshAll();
          })
          .on("postgres_changes", { event: "*", schema: "public", table: "device_activity" }, () => {
            void refreshAll();
          })
          .subscribe();
      } catch {
        // ignore realtime setup errors
      }
    };

    void init();
    return () => {
      active = false;
      if (channel) void channel.unsubscribe();
    };
  }, []);

  const keyByPhone = useMemo(() => {
    const map = new Map<string, DeviceKeyRecord>();
    for (const k of keys) map.set(k.phoneNormalized, k);
    return map;
  }, [keys]);

  const filteredClients = useMemo(() => {
    return clients.filter((c) => {
      if (statusFilter === "online" && !c.appOnline) return false;
      if (statusFilter === "manual" && c.status !== "manual_action") return false;
      if (statusFilter === "completed" && c.status !== "completed") return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      const linkedKey = keyByPhone.get(normalizePhone(c.phone));
      return (
        c.phone.toLowerCase().includes(q) ||
        c.fullName.toLowerCase().includes(q) ||
        (linkedKey?.pairKey.toLowerCase().includes(q) ?? false)
      );
    });
  }, [clients, keyByPhone, search, statusFilter]);

  const startClient = async (client: ClientRecord, focusTab = true) => {
    const res = (await chrome.runtime.sendMessage({
      type: "START_CLIENT_TAB",
      client,
      focusTab,
    })) as { ok?: boolean; error?: string };
    if (res?.error) {
      showToast(res.error);
    } else {
      showToast(`Started automation tab for ${client.fullName}`);
      void refreshAll();
    }
  };

  const stopClient = async (clientId: number) => {
    await chrome.runtime.sendMessage({ type: "STOP_CLIENT_TAB", clientId });
    void refreshAll();
  };

  const startBatch = async () => {
    const targets = clients.filter((c) => selectedIds.includes(c.id));
    for (let i = 0; i < targets.length; i++) {
      await startClient(targets[i], i === 0);
    }
  };

  const openSmsDrawer = async (client: ClientRecord) => {
    setSmsClient(client);
    try {
      setSmsLogs(await fetchSmsLogs(client));
    } catch {
      setSmsLogs([]);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 p-4 text-slate-900 sm:p-6">
      <div className="mx-auto max-w-7xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img src="/logo.svg" alt="IVAC Logo" className="h-10 w-10 rounded-xl shadow-xs" />
            <div>
              <h1 className="text-xl font-bold text-slate-900">IVAC Slot &amp; OTP Control</h1>
              <p className="text-xs text-slate-500">
                Direct Supabase connection · Regular Chrome/Edge automation
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => void startBatch()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-teal-500/40 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-100"
              >
                <Play className="h-3.5 w-3.5" />
                Run Batch ({selectedIds.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setGenerateKeyOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-teal-500/40 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-100"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Generate Key
            </button>
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-500"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Client
            </button>
          </div>
        </header>

        <nav className="flex items-center gap-2 border-b border-slate-200 pb-2">
          <button
            type="button"
            onClick={() => setActiveTab("automation")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold ${
              activeTab === "automation"
                ? "bg-slate-900 text-white"
                : "text-slate-600 hover:bg-slate-200/70"
            }`}
          >
            <Play className="h-3.5 w-3.5" />
            Automation ({clients.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("keys")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold ${
              activeTab === "keys"
                ? "bg-slate-900 text-white"
                : "text-slate-600 hover:bg-slate-200/70"
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            Keys ({keys.length})
          </button>
        </nav>

        {errorMsg && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-700">
            {errorMsg}
          </div>
        )}
        {toast && (
          <div className="rounded-xl border border-teal-300 bg-teal-50 px-4 py-2.5 text-xs font-medium text-teal-800">
            {toast}
          </div>
        )}

        {activeTab === "keys" ? (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Device Pairing Keys</h2>
                <p className="text-xs text-slate-500">
                  Saved directly in Supabase. Only phones with a valid Phone + Pair Key can forward OTPs.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setGenerateKeyOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-500"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Generate Key
                </button>
                {keys.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm("Remove ALL keys?")) {
                        void deleteAllDeviceKeys().then(refreshAll);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove All Keys
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3">Pair Key</th>
                    <th className="px-4 py-3">Label</th>
                    <th className="px-4 py-3">Bound Device</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {keys.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                        No keys yet. Click Generate Key to authorize a phone.
                      </td>
                    </tr>
                  ) : (
                    keys.map((k) => (
                      <tr key={k.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-medium text-slate-900">{k.phone}</td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard.writeText(k.pairKey);
                              showToast(`Copied ${k.pairKey}`);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 font-mono font-bold text-teal-700"
                          >
                            {k.pairKey}
                            <Copy className="h-3 w-3" />
                          </button>
                        </td>
                        <td className="px-4 py-3 text-slate-600">{k.label || "—"}</td>
                        <td className="px-4 py-3 text-slate-500">
                          {k.deviceId ? `Paired (${k.deviceId.slice(0, 8)}…)` : "Waiting"}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void deleteDeviceKey(k.id).then(refreshAll)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-600 hover:bg-rose-100"
                          >
                            <Trash2 className="h-3 w-3" />
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <section className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard title="Total Clients" value={summary.totalClients} icon={<Users className="h-4 w-4 text-slate-600" />} />
              <StatCard title="App Online" value={summary.appOnline} icon={<Smartphone className="h-4 w-4 text-emerald-600" />} />
              <StatCard title="Waiting OTP" value={summary.pending} icon={<Clock className="h-4 w-4 text-violet-600" />} />
              <StatCard title="Completed" value={summary.completed} icon={<Check className="h-4 w-4 text-teal-600" />} />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, phone, or key..."
                  className="w-64 rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 outline-none focus:border-teal-500"
                />
              </div>
              <div className="flex gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
                {(["all", "online", "manual", "completed"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setStatusFilter(f)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium capitalize ${
                      statusFilter === f ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-3 py-3">
                      <input
                        type="checkbox"
                        checked={filteredClients.length > 0 && selectedIds.length === filteredClients.length}
                        onChange={() =>
                          setSelectedIds(
                            selectedIds.length === filteredClients.length
                              ? []
                              : filteredClients.map((c) => c.id),
                          )
                        }
                      />
                    </th>
                    <th className="px-3 py-3">Client</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3">OTP</th>
                    <th className="px-3 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredClients.map((client) => {
                    const linkedKey = keyByPhone.get(normalizePhone(client.phone));
                    const isRunning =
                      client.status === "logging_in" ||
                      client.status === "waiting_otp" ||
                      client.status === "logged_in" ||
                      client.status === "selecting_slot";

                    return (
                      <tr key={client.id} className="hover:bg-slate-50">
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(client.id)}
                            onChange={() =>
                              setSelectedIds((prev) =>
                                prev.includes(client.id)
                                  ? prev.filter((id) => id !== client.id)
                                  : [...prev, client.id],
                              )
                            }
                          />
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-semibold text-slate-900">{client.fullName}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="font-mono text-slate-500">{client.phone}</span>
                            <span className={client.appOnline ? "text-emerald-600 font-medium" : "text-slate-400"}>
                              {client.appOnline ? "Online" : "Offline"}
                            </span>
                            {linkedKey && (
                              <span className="rounded bg-teal-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-teal-700">
                                {linkedKey.pairKey}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE[client.status]}`}>
                            {client.status}
                          </span>
                          {client.statusNote && (
                            <div className="mt-1 max-w-xs truncate text-[11px] text-slate-500">
                              {client.statusNote}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-1.5">
                            {client.latestOtp ? (
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard.writeText(client.latestOtp!);
                                  showToast(`Copied OTP ${client.latestOtp}`);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2 py-1 font-mono font-bold text-teal-700"
                              >
                                {client.latestOtp}
                                <Copy className="h-3 w-3" />
                              </button>
                            ) : (
                              <input
                                value={manualOtpMap[client.id] ?? ""}
                                onChange={(e) =>
                                  setManualOtpMap((prev) => ({
                                    ...prev,
                                    [client.id]: e.target.value.replace(/\D/g, "").slice(0, 8),
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && (manualOtpMap[client.id]?.length ?? 0) >= 4) {
                                    void submitManualOtp(client, manualOtpMap[client.id]).then(() => {
                                      setManualOtpMap((prev) => {
                                        const next = { ...prev };
                                        delete next[client.id];
                                        return next;
                                      });
                                      void refreshAll();
                                    });
                                  }
                                }}
                                placeholder="Paste OTP"
                                className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900"
                              />
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center justify-end gap-1">
                            {!isRunning ? (
                              <button
                                type="button"
                                onClick={() => void startClient(client, true)}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 font-semibold text-white hover:bg-slate-800"
                              >
                                <Play className="h-3 w-3" />
                                Start
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void stopClient(client.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-700 hover:bg-slate-100"
                              >
                                <Square className="h-3 w-3" />
                                Stop
                              </button>
                            )}
                            {client.hasPassword && (
                              <button
                                type="button"
                                title="Copy password"
                                onClick={() => {
                                  void getClientPassword(client.id).then((pw) => {
                                    void navigator.clipboard.writeText(pw);
                                    showToast(`Password copied for ${client.fullName}`);
                                  });
                                }}
                                className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100"
                              >
                                <Lock className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              title="SMS logs"
                              onClick={() => void openSmsDrawer(client)}
                              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100"
                            >
                              <MessageSquare className="h-3.5 w-3.5" />
                            </button>
                            {client.pdfs.length > 0 && (
                              <button
                                type="button"
                                title="Open PDF"
                                onClick={() =>
                                  void openPdfInTab(client.pdfs[client.pdfs.length - 1].storedPath)
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-teal-700 hover:bg-slate-100"
                              >
                                <FileText className="h-3.5 w-3.5" />
                                {client.pdfs.length}
                              </button>
                            )}
                            <label
                              title="Upload PDF"
                              className="cursor-pointer rounded-lg border border-dashed border-slate-300 bg-slate-50 p-1.5 text-slate-600 hover:border-teal-500"
                            >
                              <Upload className="h-3.5 w-3.5" />
                              <input
                                type="file"
                                multiple
                                accept="application/pdf,.pdf"
                                className="hidden"
                                onChange={(e) => {
                                  const files = e.target.files ? Array.from(e.target.files) : [];
                                  if (files.length > 0) {
                                    void uploadClientPdfs(client.id, files).then(refreshAll);
                                  }
                                  e.target.value = "";
                                }}
                              />
                            </label>
                            <button
                              type="button"
                              title="Mark completed"
                              onClick={() =>
                                void updateClientStatus(client.id, "completed", "Completed").then(
                                  refreshAll,
                                )
                              }
                              className="rounded-lg border border-slate-200 bg-white p-1.5 text-emerald-600 hover:bg-slate-100"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Delete client"
                              onClick={() => void deleteClient(client).then(refreshAll)}
                              className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      {generateKeyOpen && (
        <ExtGenerateKeyModal
          onClose={() => setGenerateKeyOpen(false)}
          onGenerated={() => {
            void refreshAll();
          }}
        />
      )}

      {addOpen && (
        <ExtAddClientModal
          keys={keys}
          onClose={() => setAddOpen(false)}
          onCreated={() => {
            void refreshAll();
          }}
        />
      )}

      {smsClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">SMS Logs — {smsClient.fullName}</h3>
              <button type="button" onClick={() => setSmsClient(null)} className="text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 max-h-80 space-y-2 overflow-y-auto">
              {smsLogs.length === 0 ? (
                <p className="text-xs text-slate-500">No OTP logs yet.</p>
              ) : (
                smsLogs.map((l) => (
                  <div key={l.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                    <div className="flex justify-between font-mono font-bold text-teal-700">
                      <span>{l.otp}</span>
                      <span className="text-slate-500">{l.sender ?? "SMS"}</span>
                    </div>
                    <p className="mt-1 text-slate-700">{l.message}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({ title, value, icon }: { title: string; value: number; icon: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>{title}</span>
        {icon}
      </div>
      <div className="mt-1 text-xl font-bold text-slate-900">{value}</div>
    </div>
  );
}

function ExtGenerateKeyModal({
  onClose,
  onGenerated,
}: {
  onClose: () => void;
  onGenerated: () => void;
}) {
  const [phone, setPhone] = useState("");
  const [label, setLabel] = useState("");
  const [created, setCreated] = useState<DeviceKeyRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const k = await generateDeviceKey(phone, label);
      setCreated(k);
      onGenerated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate key");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">Generate Device Pair Key</h2>
          <button type="button" onClick={onClose} className="text-slate-400">
            <X className="h-4 w-4" />
          </button>
        </div>
        {created ? (
          <div className="mt-4 space-y-3">
            <p className="text-xs text-slate-600">Saved to Supabase for {created.phone}:</p>
            <div className="flex items-center justify-between rounded-xl border border-teal-200 bg-teal-50 px-3 py-2.5 font-mono text-base font-bold text-teal-700">
              <span>{created.pairKey}</span>
              <button
                type="button"
                onClick={() => void navigator.clipboard.writeText(created.pairKey)}
                className="rounded-lg bg-teal-600 px-2.5 py-1 text-xs text-white"
              >
                Copy
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-xl bg-slate-900 py-2 text-xs font-semibold text-white"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-4 space-y-3">
            {error && <div className="text-xs text-rose-600">{error}</div>}
            <input
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Phone e.g. 01712345678"
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-900"
            />
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Label (optional)"
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-900"
            />
            <button
              type="submit"
              className="w-full rounded-xl bg-teal-600 py-2 text-xs font-semibold text-white hover:bg-teal-500"
            >
              Generate &amp; Save
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

function ExtAddClientModal({
  keys,
  onClose,
  onCreated,
}: {
  keys: DeviceKeyRecord[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [ivacPassword, setIvacPassword] = useState("");
  const [slotMode, setSlotMode] = useState<SlotMode>("auto");
  const [dateInput, setDateInput] = useState("");
  const [preferredDates, setPreferredDates] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [autoKey, setAutoKey] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const matched = keys.find((k) => k.phoneNormalized === normalizePhone(phone));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await createClientWithPdfs({
        phone,
        fullName,
        ivacPassword,
        slotMode,
        preferredDates: slotMode === "preferred" ? preferredDates : [],
        files,
      });
      if (!matched && autoKey && phone.trim().length >= 6) {
        await generateDeviceKey(phone.trim(), fullName.trim());
      }
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save client");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">Add Client</h2>
          <button type="button" onClick={onClose} className="text-slate-400">
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={submit} className="mt-4 space-y-3 text-xs">
          {error && <div className="text-rose-600">{error}</div>}
          {keys.length > 0 && (
            <select
              onChange={(e) => {
                const chosen = keys.find((k) => String(k.id) === e.target.value);
                if (chosen) {
                  setPhone(chosen.phone);
                  if (!fullName && chosen.label) setFullName(chosen.label);
                }
              }}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-slate-900"
            >
              <option value="">— Select existing Device Key (optional) —</option>
              {keys.map((k) => (
                <option key={k.id} value={String(k.id)}>
                  {k.pairKey} — {k.phone}
                </option>
              ))}
            </select>
          )}
          <input
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Client Name *"
            className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-slate-900"
          />
          <input
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="IVAC Mobile Number *"
            className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-slate-900"
          />
          {!matched && (
            <label className="flex items-center gap-2 text-slate-600">
              <input type="checkbox" checked={autoKey} onChange={(e) => setAutoKey(e.target.checked)} />
              Auto-generate Device Key
            </label>
          )}
          <input
            required
            type="password"
            value={ivacPassword}
            onChange={(e) => setIvacPassword(e.target.value)}
            placeholder="IVAC Password *"
            className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-slate-900"
          />
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setSlotMode("auto")}
              className={`rounded-lg border py-1.5 font-semibold ${
                slotMode === "auto"
                  ? "border-teal-500 bg-teal-50 text-teal-700"
                  : "border-slate-300 text-slate-500"
              }`}
            >
              Auto Slot
            </button>
            <button
              type="button"
              onClick={() => setSlotMode("preferred")}
              className={`rounded-lg border py-1.5 font-semibold ${
                slotMode === "preferred"
                  ? "border-teal-500 bg-teal-50 text-teal-700"
                  : "border-slate-300 text-slate-500"
              }`}
            >
              Preferred Dates
            </button>
          </div>
          {slotMode === "preferred" && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
              <div className="flex gap-2">
                <input
                  type="date"
                  value={dateInput}
                  onChange={(e) => setDateInput(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-slate-900"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (dateInput && !preferredDates.includes(dateInput)) {
                      setPreferredDates((p) => [...p, dateInput]);
                      setDateInput("");
                    }
                  }}
                  className="rounded-lg bg-teal-600 px-3 py-1 font-semibold text-white"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {preferredDates.map((d) => (
                  <span key={d} className="rounded bg-teal-50 px-2 py-0.5 font-mono text-teal-700">
                    {d}
                  </span>
                ))}
              </div>
            </div>
          )}
          <input
            type="file"
            multiple
            accept="application/pdf,.pdf"
            onChange={(e) => setFiles(e.target.files ? Array.from(e.target.files) : [])}
            className="w-full text-slate-600"
          />
          <button
            type="submit"
            className="w-full rounded-xl bg-teal-600 py-2 font-semibold text-white hover:bg-teal-500"
          >
            Save Client
          </button>
        </form>
      </div>
    </div>
  );
}
