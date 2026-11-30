import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { getClientById, updateClientStatus } from "./db.js";
import { broadcastSse } from "./events.js";

const IVAC_PORTAL_URL = "https://appointment.ivacbd.com/";

interface ActiveSession {
  context: BrowserContext;
  page: Page;
  otpWaiter?: (otp: string) => void;
  continueWaiter?: () => void;
}

let sharedBrowser: Browser | null = null;
const sessions = new Map<number, ActiveSession>();

async function ensureBrowser(): Promise<Browser> {
  if (sharedBrowser && sharedBrowser.isConnected()) {
    return sharedBrowser;
  }
  sharedBrowser = await chromium.launch({
    headless: false,
    args: ["--start-maximized"],
  });
  return sharedBrowser;
}

/**
 * Picks the highest-priority preferred date that exists in availableDates.
 */
export function pickFirstAvailableDate(
  preferredDates: string[],
  availableDates: string[],
): string | null {
  const available = new Set(availableDates.map((d) => d.trim()));
  for (const preferred of preferredDates) {
    if (available.has(preferred.trim())) {
      return preferred.trim();
    }
  }
  return null;
}

export function deliverOtpToSession(clientId: number, otp: string): boolean {
  const session = sessions.get(clientId);
  if (!session?.otpWaiter) return false;
  const resolve = session.otpWaiter;
  session.otpWaiter = undefined;
  resolve(otp);
  return true;
}

/**
 * Checks if a fresh OTP is already in the database for this client;
 * otherwise marks waiting_otp and waits for either the Android app or manual paste.
 */
export function waitForClientOtp(clientId: number, timeoutMs = 180_000): Promise<string> {
  const client = getClientById(clientId);
  if (!client) return Promise.reject(new Error("Client not found"));

  if (client.latestOtp && client.latestOtpAt) {
    const ageMs = Date.now() - new Date(client.latestOtpAt).getTime();
    if (ageMs <= 3 * 60_000) {
      return Promise.resolve(client.latestOtp);
    }
  }

  updateClientStatus(clientId, "waiting_otp", "Waiting for OTP from app or manual paste");
  broadcastSse({ type: "clients_updated" });

  return new Promise((resolve, reject) => {
    const session = sessions.get(clientId);
    if (!session) {
      reject(new Error("No active browser session"));
      return;
    }

    const timer = setTimeout(() => {
      session.otpWaiter = undefined;
      reject(new Error("Timed out waiting for OTP"));
    }, timeoutMs);

    session.otpWaiter = (otp: string) => {
      clearTimeout(timer);
      resolve(otp);
    };
  });
}

/**
 * Pauses the workflow at `manual_action` until the operator clicks Continue
 * on the dashboard (`POST /api/clients/:id/continue`).
 */
export function waitForContinue(
  clientId: number,
  reason: string,
  timeoutMs = 600_000,
): Promise<void> {
  updateClientStatus(clientId, "manual_action", reason);
  broadcastSse({
    type: "manual_action_required",
    clientId,
    phone: getClientById(clientId)?.phone ?? "",
    reason,
  });
  broadcastSse({ type: "clients_updated" });

  return new Promise((resolve, reject) => {
    const session = sessions.get(clientId);
    if (!session) {
      reject(new Error("No active browser session"));
      return;
    }

    const timer = setTimeout(() => {
      session.continueWaiter = undefined;
      reject(new Error("Timed out waiting for manual action"));
    }, timeoutMs);

    session.continueWaiter = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}

export function resumeClientSession(clientId: number): boolean {
  const session = sessions.get(clientId);
  if (!session?.continueWaiter) return false;
  const resolve = session.continueWaiter;
  session.continueWaiter = undefined;
  resolve();
  return true;
}

export async function startClientSession(clientId: number): Promise<void> {
  const client = getClientById(clientId);
  if (!client) throw new Error("Client not found");

  updateClientStatus(clientId, "logging_in", "Opening IVAC portal browser session...");
  broadcastSse({ type: "clients_updated" });

  try {
    const browser = await ensureBrowser();
    const existing = sessions.get(clientId);
    if (existing) {
      await existing.context.close().catch(() => undefined);
      sessions.delete(clientId);
    }

    const context = await browser.newContext({ viewport: null });
    const page = await context.newPage();
    sessions.set(clientId, { context, page });

    context.on("close", () => {
      sessions.delete(clientId);
    });

    await page.goto(IVAC_PORTAL_URL, { waitUntil: "domcontentloaded", timeout: 30_000 });

    updateClientStatus(
      clientId,
      "manual_action",
      `Browser ready for ${client.phone}. Complete login/CAPTCHA if shown, or request OTP.`,
    );
    broadcastSse({
      type: "manual_action_required",
      clientId,
      phone: client.phone,
      reason: "Browser opened on IVAC portal",
    });
    broadcastSse({ type: "clients_updated" });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to launch Playwright browser";
    updateClientStatus(clientId, "failed", message);
    broadcastSse({ type: "clients_updated" });
  }
}

export async function continueClientSession(clientId: number): Promise<void> {
  const client = getClientById(clientId);
  if (!client) throw new Error("Client not found");

  if (resumeClientSession(clientId)) {
    updateClientStatus(clientId, "selecting_slot", "Resumed after manual action");
    broadcastSse({ type: "clients_updated" });
    return;
  }

  const session = sessions.get(clientId);
  if (!session) {
    await startClientSession(clientId);
    return;
  }

  await session.page.bringToFront().catch(() => undefined);
  updateClientStatus(
    clientId,
    "selecting_slot",
    `Session active. Priority dates: ${client.preferredDates.join(" -> ")}`,
  );
  broadcastSse({ type: "clients_updated" });
}

export async function closeClientSession(clientId: number): Promise<void> {
  const session = sessions.get(clientId);
  if (!session) return;
  await session.context.close().catch(() => undefined);
  sessions.delete(clientId);
}
