import { useEffect, useState } from "react";
import type { ClientRecord, SmsLogRecord } from "@ivac/shared";
import { Copy, MessageSquare, X } from "lucide-react";
import { fetchSmsLogs } from "../api";

interface SmsDrawerProps {
  client: ClientRecord | null;
  onClose: () => void;
}

export function SmsDrawer({ client, onClose }: SmsDrawerProps) {
  const [logs, setLogs] = useState<SmsLogRecord[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!client) return;
    setLoading(true);
    fetchSmsLogs(client.id)
      .then(setLogs)
      .finally(() => setLoading(false));
  }, [client, client?.latestOtpAt]);

  if (!client) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <MessageSquare className="h-5 w-5 text-teal-600 dark:text-teal-400" />
            <div>
              <h3 className="font-bold text-slate-900 dark:text-white">{client.fullName}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {client.phone} • SMS &amp; OTP History
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto">
          {loading ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">Loading SMS logs...</p>
          ) : logs.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              No OTP SMS received for this client yet.
            </div>
          ) : (
            logs.map((log) => (
              <div
                key={log.id}
                className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950"
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 rounded-lg bg-teal-500/15 px-2.5 py-1 font-mono text-sm font-bold text-teal-700 dark:text-teal-300">
                    {log.otp}
                    <button
                      type="button"
                      onClick={() => navigator.clipboard.writeText(log.otp)}
                      title="Copy OTP"
                      className="text-teal-600 hover:text-teal-900 dark:text-teal-400 dark:hover:text-white"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  </span>
                  <span className="text-xs text-slate-500">
                    {new Date(log.receivedAt).toLocaleString()}
                  </span>
                </div>
                {log.sender && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">From: {log.sender}</p>
                )}
                <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                  {log.message}
                </p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
