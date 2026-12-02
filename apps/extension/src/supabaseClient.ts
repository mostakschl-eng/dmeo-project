import { createClient as createSbClient, type SupabaseClient } from "@supabase/supabase-js";
import type {
  ClientPdfRecord,
  ClientRecord,
  ClientStatus,
  DashboardSummary,
  DeviceKeyRecord,
  SlotMode,
  SmsLogRecord,
} from "./types";

declare const __IVAC_SUPABASE_URL__: string;
declare const __IVAC_SUPABASE_ANON_KEY__: string;
declare const __IVAC_OPERATOR_EMAIL__: string;
declare const __IVAC_OPERATOR_PASSWORD__: string;

const PDF_BUCKET = "client-pdfs";
const ONLINE_WINDOW_MS = 15 * 60 * 1000;
const KEY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("880") && digits.length >= 13) {
    return digits.slice(2);
  }
  return digits;
}

function generatePairKeyCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => KEY_ALPHABET[b % KEY_ALPHABET.length]).join("");
  return `IVAC-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

function isOnline(lastHeartbeatAt: string | null): boolean {
  if (!lastHeartbeatAt) return false;
  const ts = Date.parse(lastHeartbeatAt);
  return Number.isFinite(ts) && Date.now() - ts <= ONLINE_WINDOW_MS;
}

let cachedClient: SupabaseClient | null = null;
let authPromise: Promise<void> | null = null;

const chromeAuthStorage = {
  getItem: async (key: string): Promise<string | null> => {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      const res = await chrome.storage.local.get(key);
      return (res[key] as string | undefined) ?? null;
    }
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  },
  setItem: async (key: string, value: string): Promise<void> => {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      await chrome.storage.local.set({ [key]: value });
      return;
    }
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  },
  removeItem: async (key: string): Promise<void> => {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      await chrome.storage.local.remove(key);
      return;
    }
    if (typeof localStorage !== "undefined") localStorage.removeItem(key);
  },
};

export function getSupabaseInstance(): SupabaseClient {
  if (!cachedClient) {
    cachedClient = createSbClient(__IVAC_SUPABASE_URL__, __IVAC_SUPABASE_ANON_KEY__, {
      auth: {
        storage: chromeAuthStorage,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return cachedClient;
}

export async function getAuthSession() {
  const sb = getSupabaseInstance();
  const { data, error } = await sb.auth.getSession();
  if (error) throw new Error(error.message);
  return data.session;
}

export async function signInOperator(email: string, password: string) {
  const sb = getSupabaseInstance();
  const { data, error } = await sb.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw new Error(error.message);
  authPromise = Promise.resolve();
  return data.session;
}

export async function signOutOperator() {
  const sb = getSupabaseInstance();
  authPromise = null;
  const { error } = await sb.auth.signOut();
  if (error) throw new Error(error.message);
}

export async function getSupabaseClient(): Promise<SupabaseClient> {
  const sb = getSupabaseInstance();

  if (!authPromise) {
    authPromise = (async () => {
      const { data } = await sb.auth.getSession();
      if (!data.session && __IVAC_OPERATOR_EMAIL__ && __IVAC_OPERATOR_PASSWORD__) {
        const { error } = await sb.auth.signInWithPassword({
          email: __IVAC_OPERATOR_EMAIL__,
          password: __IVAC_OPERATOR_PASSWORD__,
        });
        if (error) {
          authPromise = null;
          throw new Error(`Supabase sign-in failed: ${error.message}`);
        }
      }
    })();
  }

  await authPromise;
  return sb;
}

interface ActivityRow {
  phone_normalized: string;
  device_id: string | null;
  app_version: string | null;
  last_heartbeat_at: string | null;
  latest_otp: string | null;
  latest_otp_at: string | null;
  sms_logs: unknown;
}

function parseJsonPdfs(raw: unknown, clientId: number): ClientPdfRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const p = (item ?? {}) as Record<string, unknown>;
    return {
      id: Number(p.id ?? idx + 1),
      clientId,
      originalName: String(p.originalName ?? "webfile.pdf"),
      storedPath: String(p.storagePath ?? p.storedPath ?? ""),
      uploadedAt: String(p.uploadedAt ?? new Date().toISOString()),
    };
  });
}

function mapClientRow(row: Record<string, unknown>, act: ActivityRow | undefined): ClientRecord {
  const id = Number(row.id);
  const pdfs = parseJsonPdfs(row.pdfs, id);
  const lastHeartbeatAt = act?.last_heartbeat_at ?? null;
  const slotMode: SlotMode = String(row.slot_mode ?? "auto") === "preferred" ? "preferred" : "auto";
  const preferredDates = Array.isArray(row.preferred_dates)
    ? row.preferred_dates.map((d) => String(d).trim()).filter(Boolean)
    : [];

  return {
    id,
    phone: String(row.phone),
    fullName: String(row.full_name),
    hasPassword: Boolean(String(row.ivac_password ?? "").trim()),
    slotMode,
    preferredDates,
    selectedDate: (row.selected_date as string | null) ?? null,
    pdfOriginalName: pdfs[0]?.originalName ?? null,
    pdfStoredPath: pdfs[0]?.storedPath ?? null,
    pdfs,
    status: String(row.status) as ClientStatus,
    statusNote: (row.status_note as string | null) ?? null,
    deviceId: act?.device_id ?? null,
    appVersion: act?.app_version ?? null,
    lastHeartbeatAt,
    appOnline: isOnline(lastHeartbeatAt),
    latestOtp: act?.latest_otp ?? null,
    latestOtpAt: act?.latest_otp_at ?? null,
    notes: String(row.notes ?? ""),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapDeviceKeyRow(
  row: Record<string, unknown>,
  act?: { last_heartbeat_at: string | null },
): DeviceKeyRecord {
  const lastHeartbeatAt = act?.last_heartbeat_at ?? null;
  return {
    id: Number(row.id),
    phone: String(row.phone),
    phoneNormalized: String(row.phone_normalized),
    pairKey: String(row.pair_key),
    label: String(row.label ?? ""),
    deviceId: (row.device_id as string | null) ?? null,
    isActive: Boolean(row.is_active),
    appOnline: isOnline(lastHeartbeatAt),
    lastHeartbeatAt,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function fetchDashboardData(): Promise<{
  clients: ClientRecord[];
  summary: DashboardSummary;
}> {
  const sb = await getSupabaseClient();
  const [clientsRes, actRes] = await Promise.all([
    sb.from("clients").select("*").order("id", { ascending: false }),
    sb
      .from("device_activity")
      .select("phone_normalized, device_id, app_version, last_heartbeat_at, latest_otp, latest_otp_at"),
  ]);
  if (clientsRes.error) throw new Error(clientsRes.error.message);
  if (actRes.error) throw new Error(actRes.error.message);

  const actByPhone = new Map<string, ActivityRow>();
  for (const row of (actRes.data ?? []) as ActivityRow[]) {
    actByPhone.set(row.phone_normalized, row);
  }

  const clients = (clientsRes.data ?? []).map((row) =>
    mapClientRow(row, actByPhone.get(String(row.phone_normalized))),
  );

  const summary: DashboardSummary = {
    totalClients: clients.length,
    loggedIn: clients.filter((c) => c.status === "logged_in" || c.status === "selecting_slot")
      .length,
    pending: clients.filter((c) => c.status === "logging_in" || c.status === "waiting_otp").length,
    manualAction: clients.filter((c) => c.status === "manual_action").length,
    completed: clients.filter((c) => c.status === "completed").length,
    appOnline: clients.filter((c) => c.appOnline).length,
  };

  return { clients, summary };
}

export async function getClientPassword(clientId: number): Promise<string> {
  const sb = await getSupabaseClient();
  const { data, error } = await sb
    .from("clients")
    .select("ivac_password")
    .eq("id", clientId)
    .single();
  if (error) throw new Error(error.message);
  return String(data.ivac_password ?? "");
}

export async function createClientWithPdfs(input: {
  phone: string;
  fullName: string;
  ivacPassword: string;
  slotMode: SlotMode;
  preferredDates: string[];
  files: File[];
}): Promise<void> {
  const sb = await getSupabaseClient();
  const norm = normalizePhone(input.phone);
  const now = new Date().toISOString();

  const uploadedPdfs: Array<{
    id: number;
    originalName: string;
    storagePath: string;
    uploadedAt: string;
  }> = [];

  for (let i = 0; i < input.files.length; i++) {
    const file = input.files[i];
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storagePath = `${norm}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`;
    const { error: upErr } = await sb.storage.from(PDF_BUCKET).upload(storagePath, file, {
      contentType: "application/pdf",
      upsert: true,
    });
    if (upErr) throw new Error(upErr.message);
    uploadedPdfs.push({
      id: Date.now() + i,
      originalName: file.name,
      storagePath,
      uploadedAt: now,
    });
  }

  const [{ data: keyRow }, { data: existingRow }] = await Promise.all([
    sb.from("device_keys").select("id").eq("phone_normalized", norm).maybeSingle(),
    sb.from("clients").select("pdfs").eq("phone_normalized", norm).maybeSingle(),
  ]);

  const existingPdfs = Array.isArray(existingRow?.pdfs) ? existingRow.pdfs : [];
  const { error } = await sb.from("clients").upsert(
    {
      phone: input.phone.trim(),
      phone_normalized: norm,
      full_name: input.fullName.trim(),
      ivac_password: input.ivacPassword.trim(),
      slot_mode: input.slotMode,
      preferred_dates: input.preferredDates,
      device_key_id: keyRow?.id ?? null,
      pdfs: [...existingPdfs, ...uploadedPdfs],
      updated_at: now,
    },
    { onConflict: "phone_normalized" },
  );
  if (error) throw new Error(error.message);
}

export async function uploadClientPdfs(clientId: number, files: File[]): Promise<void> {
  if (files.length === 0) return;
  const sb = await getSupabaseClient();
  const { data: row, error: fetchErr } = await sb
    .from("clients")
    .select("phone_normalized, pdfs")
    .eq("id", clientId)
    .single();
  if (fetchErr) throw new Error(fetchErr.message);

  const norm = String(row.phone_normalized);
  const now = new Date().toISOString();
  const added: Array<{ id: number; originalName: string; storagePath: string; uploadedAt: string }> =
    [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storagePath = `${norm}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`;
    const { error: upErr } = await sb.storage.from(PDF_BUCKET).upload(storagePath, file, {
      contentType: "application/pdf",
      upsert: true,
    });
    if (upErr) throw new Error(upErr.message);
    added.push({
      id: Date.now() + i,
      originalName: file.name,
      storagePath,
      uploadedAt: now,
    });
  }

  const existingPdfs = Array.isArray(row.pdfs) ? row.pdfs : [];
  const { error } = await sb
    .from("clients")
    .update({ pdfs: [...existingPdfs, ...added], updated_at: now })
    .eq("id", clientId);
  if (error) throw new Error(error.message);
}

export async function openPdfInTab(storagePath: string): Promise<void> {
  const sb = await getSupabaseClient();
  const { data, error } = await sb.storage.from(PDF_BUCKET).createSignedUrl(storagePath, 120);
  if (error || !data?.signedUrl) {
    throw new Error(error?.message ?? "Failed to open PDF");
  }
  await chrome.tabs.create({ url: data.signedUrl });
}

export async function updateClientStatus(
  clientId: number,
  status: ClientStatus,
  statusNote?: string | null,
  selectedDate?: string | null,
): Promise<void> {
  const sb = await getSupabaseClient();
  const payload: Record<string, unknown> = {
    status,
    updated_at: new Date().toISOString(),
  };
  if (statusNote !== undefined) payload.status_note = statusNote;
  if (selectedDate !== undefined) payload.selected_date = selectedDate;
  const { error } = await sb.from("clients").update(payload).eq("id", clientId);
  if (error) throw new Error(error.message);
}

export async function deleteClient(client: ClientRecord): Promise<void> {
  const sb = await getSupabaseClient();
  const paths = client.pdfs.map((p) => p.storedPath).filter(Boolean);
  if (paths.length > 0) {
    await sb.storage.from(PDF_BUCKET).remove(paths);
  }
  const { error } = await sb.from("clients").delete().eq("id", client.id);
  if (error) throw new Error(error.message);
}

export async function submitManualOtp(client: ClientRecord, otp: string): Promise<void> {
  const sb = await getSupabaseClient();
  const norm = normalizePhone(client.phone);
  const now = new Date().toISOString();
  const [{ data: keyRow }, { data: actRow }] = await Promise.all([
    sb.from("device_keys").select("id").eq("phone_normalized", norm).maybeSingle(),
    sb.from("device_activity").select("sms_logs").eq("phone_normalized", norm).maybeSingle(),
  ]);

  if (!keyRow?.id) {
    throw new Error("Generate a Device Key for this phone first to store OTP logs.");
  }

  const entry = {
    id: Date.now(),
    otp,
    sender: "Manual (Extension)",
    message: `Manual OTP entered: ${otp}`,
    receivedAt: now,
  };
  const existingLogs = Array.isArray(actRow?.sms_logs) ? actRow.sms_logs : [];
  const { error } = await sb.from("device_activity").upsert(
    {
      device_key_id: keyRow.id,
      phone_normalized: norm,
      latest_otp: otp,
      latest_otp_at: now,
      sms_logs: [entry, ...existingLogs].slice(0, 50),
      updated_at: now,
    },
    { onConflict: "phone_normalized" },
  );
  if (error) throw new Error(error.message);
}

export async function clearClientOtp(client: ClientRecord): Promise<void> {
  const sb = await getSupabaseClient();
  const norm = normalizePhone(client.phone);
  const { error } = await sb
    .from("device_activity")
    .update({
      latest_otp: null,
      latest_otp_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("phone_normalized", norm);
  if (error) throw new Error(error.message);
}

export async function fetchSmsLogs(client: ClientRecord): Promise<SmsLogRecord[]> {
  const sb = await getSupabaseClient();
  const norm = normalizePhone(client.phone);
  const { data, error } = await sb
    .from("device_activity")
    .select("sms_logs")
    .eq("phone_normalized", norm)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || !Array.isArray(data.sms_logs)) return [];
  return data.sms_logs.map((item, idx) => {
    const s = (item ?? {}) as Record<string, unknown>;
    return {
      id: Number(s.id ?? idx + 1),
      clientId: client.id,
      phone: client.phone,
      otp: String(s.otp ?? ""),
      sender: (s.sender as string | null) ?? null,
      message: String(s.message ?? ""),
      receivedAt: String(s.receivedAt ?? new Date().toISOString()),
    };
  });
}

export async function fetchDeviceKeys(): Promise<DeviceKeyRecord[]> {
  const sb = await getSupabaseClient();
  const [{ data, error }, { data: actRows }] = await Promise.all([
    sb.from("device_keys").select("*").order("updated_at", { ascending: false }),
    sb.from("device_activity").select("phone_normalized, last_heartbeat_at"),
  ]);
  if (error) throw new Error(error.message);
  const actMap = new Map<string, { last_heartbeat_at: string | null }>();
  for (const a of actRows ?? []) {
    actMap.set(String(a.phone_normalized), {
      last_heartbeat_at: (a.last_heartbeat_at as string | null) ?? null,
    });
  }
  return (data ?? []).map((row) =>
    mapDeviceKeyRow(row, actMap.get(String(row.phone_normalized ?? ""))),
  );
}

export async function generateDeviceKey(phone: string, label = ""): Promise<DeviceKeyRecord> {
  const sb = await getSupabaseClient();
  const norm = normalizePhone(phone);
  const pairKey = generatePairKeyCode();
  const now = new Date().toISOString();

  const { data, error } = await sb
    .from("device_keys")
    .upsert(
      {
        phone: phone.trim(),
        phone_normalized: norm,
        pair_key: pairKey,
        label: label.trim(),
        device_id: null,
        is_active: true,
        updated_at: now,
      },
      { onConflict: "phone_normalized" },
    )
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to generate key");

  await sb
    .from("clients")
    .update({ device_key_id: Number(data.id), updated_at: now })
    .eq("phone_normalized", norm);

  return mapDeviceKeyRow(data);
}

export async function deleteDeviceKey(id: number): Promise<void> {
  const sb = await getSupabaseClient();
  const { error } = await sb.from("device_keys").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteAllDeviceKeys(): Promise<void> {
  const sb = await getSupabaseClient();
  const { error } = await sb.from("device_keys").delete().gte("id", 0);
  if (error) throw new Error(error.message);
}
