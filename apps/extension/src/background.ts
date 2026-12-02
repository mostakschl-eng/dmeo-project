import {
  getClientPassword,
  getSupabaseClient,
  normalizePhone,
  updateClientStatus,
} from "./supabaseClient";

export interface TabAutomationSession {
  clientId: number;
  phone: string;
  phoneNormalized: string;
  fullName: string;
  password: string;
  slotMode: "auto" | "preferred";
  preferredDates: string[];
  pdfs: Array<{ originalName: string; storedPath: string }>;
  active: boolean;
}

const SESSION_STORAGE_KEY = "ivac_tab_sessions";

async function getSessions(): Promise<Record<string, TabAutomationSession>> {
  const res = await chrome.storage.local.get(SESSION_STORAGE_KEY);
  return (res[SESSION_STORAGE_KEY] as Record<string, TabAutomationSession> | undefined) ?? {};
}

async function setSessions(sessions: Record<string, TabAutomationSession>): Promise<void> {
  await chrome.storage.local.set({ [SESSION_STORAGE_KEY]: sessions });
}

chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL("dashboard.html");
  const existing = await chrome.tabs.query({ url });
  if (existing.length > 0 && existing[0].id !== undefined) {
    await chrome.tabs.update(existing[0].id, { active: true });
    if (existing[0].windowId !== undefined) {
      await chrome.windows.update(existing[0].windowId, { focused: true });
    }
    return;
  }
  await chrome.tabs.create({ url });
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const sessions = await getSessions();
  if (sessions[String(tabId)]) {
    delete sessions[String(tabId)];
    await setSessions(sessions);
  }
});

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handle = async () => {
    if (msg?.type === "START_CLIENT_TAB") {
      const client = msg.client as {
        id: number;
        phone: string;
        fullName: string;
        slotMode: "auto" | "preferred";
        preferredDates: string[];
        pdfs: Array<{ originalName: string; storedPath: string }>;
      };
      const password = await getClientPassword(client.id);
      const tab = await chrome.tabs.create({
        url: "https://appointment.ivacbd.com/",
        active: Boolean(msg.focusTab),
      });
      if (tab.id !== undefined) {
        const sessions = await getSessions();
        sessions[String(tab.id)] = {
          clientId: client.id,
          phone: client.phone,
          phoneNormalized: normalizePhone(client.phone),
          fullName: client.fullName,
          password,
          slotMode: client.slotMode,
          preferredDates: client.preferredDates ?? [],
          pdfs: (client.pdfs ?? []).map((p) => ({
            originalName: p.originalName,
            storedPath: p.storedPath,
          })),
          active: true,
        };
        await setSessions(sessions);
        await updateClientStatus(client.id, "logging_in", "Extension opened IVAC tab...");
      }
      return { ok: true, tabId: tab.id };
    }

    if (msg?.type === "STOP_CLIENT_TAB") {
      const clientId = Number(msg.clientId);
      const sessions = await getSessions();
      for (const [tabId, sess] of Object.entries(sessions)) {
        if (sess.clientId === clientId) {
          delete sessions[tabId];
        }
      }
      await setSessions(sessions);
      await updateClientStatus(clientId, "stopped", "Stopped by operator");
      return { ok: true };
    }

    if (msg?.type === "GET_TAB_SESSION") {
      const tabId = sender.tab?.id;
      if (tabId === undefined) return { session: null };
      const sessions = await getSessions();
      return { session: sessions[String(tabId)] ?? null };
    }

    if (msg?.type === "UPDATE_STATUS") {
      await updateClientStatus(
        Number(msg.clientId),
        msg.status,
        msg.statusNote,
        msg.selectedDate,
      );
      return { ok: true };
    }

    if (msg?.type === "GET_LATEST_OTP") {
      const sb = await getSupabaseClient();
      const { data } = await sb
        .from("device_activity")
        .select("latest_otp, latest_otp_at")
        .eq("phone_normalized", String(msg.phoneNormalized))
        .maybeSingle();

      if (data?.latest_otp && data?.latest_otp_at) {
        const ageMs = Date.now() - Date.parse(String(data.latest_otp_at));
        if (Number.isFinite(ageMs) && ageMs <= 3 * 60 * 1000) {
          return { otp: String(data.latest_otp) };
        }
      }
      return { otp: null };
    }

    if (msg?.type === "FETCH_CLIENT_PDFS") {
      const sb = await getSupabaseClient();
      const pdfs = (msg.pdfs as Array<{ originalName: string; storedPath: string }>) ?? [];
      const files: Array<{ name: string; base64: string }> = [];
      for (const pdf of pdfs) {
        const { data, error } = await sb.storage.from("client-pdfs").download(pdf.storedPath);
        if (!error && data) {
          const buf = await data.arrayBuffer();
          files.push({ name: pdf.originalName, base64: arrayBufferToBase64(buf) });
        }
      }
      return { files };
    }

    return { ok: false };
  };

  void handle()
    .then((res) => sendResponse(res))
    .catch((err) =>
      sendResponse({ ok: false, error: err instanceof Error ? err.message : "Unknown error" }),
    );
  return true;
});
