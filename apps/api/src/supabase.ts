import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import dotenv from "dotenv";

// Load .env from IVAC_DATA_DIR (userData override), bundled .exe .env, cwd, or repo root
for (const candidate of [
  process.env.IVAC_DATA_DIR ? path.join(process.env.IVAC_DATA_DIR, ".env") : "",
  process.env.IVAC_BUNDLE_ENV?.trim() ?? "",
  path.resolve(process.cwd(), ".env"),
  path.resolve(process.cwd(), "../../.env"),
]) {
  if (candidate && fs.existsSync(candidate)) {
    dotenv.config({ path: candidate });
  }
}

const SUPABASE_URL = process.env.SUPABASE_URL?.trim() ?? "";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
export const PDF_BUCKET = process.env.SUPABASE_PDF_BUCKET?.trim() || "client-pdfs";

let client: SupabaseClient | null = null;

export function isSupabaseEnabled(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
}

export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseEnabled()) return null;
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });
  }
  return client;
}

export function requireSupabase(): SupabaseClient {
  const sb = getSupabase();
  if (!sb) {
    throw new Error(
      "Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env",
    );
  }
  return sb;
}

export async function uploadPdfBufferToSupabase(
  phoneNormalized: string,
  originalName: string,
  buffer: Buffer,
): Promise<string> {
  const sb = requireSupabase();
  const safeName = path.basename(originalName || "webfile.pdf").replace(/[^a-zA-Z0-9._-]/g, "_");
  const storagePath = `${phoneNormalized}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`;
  const { error } = await sb.storage.from(PDF_BUCKET).upload(storagePath, buffer, {
    contentType: "application/pdf",
    upsert: true,
  });
  if (error) {
    throw new Error(`Failed to upload PDF to Supabase Storage: ${error.message}`);
  }
  return storagePath;
}

export async function downloadPdfFromSupabase(
  storagePath: string,
  targetDir: string,
): Promise<string | null> {
  if (!storagePath) return null;
  // If it's already an existing local file (e.g. in test mode), return it directly
  if (fs.existsSync(storagePath)) {
    return storagePath;
  }

  const sb = getSupabase();
  if (!sb) return null;

  const { data, error } = await sb.storage.from(PDF_BUCKET).download(storagePath);
  if (error || !data) {
    console.error("[supabase] downloadPdf failed:", error?.message);
    return null;
  }

  fs.mkdirSync(targetDir, { recursive: true });
  const targetPath = path.join(targetDir, path.basename(storagePath));
  const arrayBuffer = await data.arrayBuffer();
  fs.writeFileSync(targetPath, Buffer.from(arrayBuffer));
  return targetPath;
}

export async function deletePdfFromSupabase(storagePath: string): Promise<void> {
  if (!storagePath) return;
  const sb = getSupabase();
  if (!sb) return;
  const { error } = await sb.storage.from(PDF_BUCKET).remove([storagePath]);
  if (error) {
    console.error("[supabase] deletePdf failed:", error.message);
  }
}

export function startSupabaseRealtime(handlers: {
  onOtpReceived: (phoneNormalized: string, otp: string) => void | Promise<void>;
  onClientsChanged?: () => void;
  onKeysChanged?: () => void;
}): void {
  const sb = getSupabase();
  if (!sb) return;

  sb.channel("ivac-3table-realtime")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "device_activity" },
      (payload) => {
        if (payload.eventType === "UPDATE" || payload.eventType === "INSERT") {
          const next = payload.new as {
            phone_normalized?: string;
            latest_otp?: string | null;
            latest_otp_at?: string | null;
          } | null;
          const prev = payload.old as {
            latest_otp_at?: string | null;
          } | null;
          if (
            next?.phone_normalized &&
            next.latest_otp &&
            next.latest_otp_at &&
            next.latest_otp_at !== prev?.latest_otp_at
          ) {
            void handlers.onOtpReceived(String(next.phone_normalized), String(next.latest_otp));
          }
        }
        handlers.onClientsChanged?.();
      },
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "clients" },
      () => {
        handlers.onClientsChanged?.();
      },
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "device_keys" },
      () => {
        handlers.onKeysChanged?.();
      },
    )
    .subscribe((status) => {
      console.log(`[supabase] Realtime status: ${status}`);
    });
}
