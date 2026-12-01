import fs from "node:fs";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { getClientById, getClientPassword, updateClientStatus } from "./db.js";
import { broadcastSse } from "./events.js";

const IVAC_PORTAL_URL = "https://appointment.ivacbd.com/";

interface ActiveSession {
  context: BrowserContext;
  page: Page;
  aborted: boolean;
  otpWaiter?: (otp: string) => void;
  otpRejecter?: (err: Error) => void;
  continueWaiter?: () => void;
  continueRejecter?: (err: Error) => void;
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
 * Picks the highest-priority preferred date, or in `auto` mode picks the first available date.
 */
export function pickFirstAvailableDate(
  preferredDates: string[],
  availableDates: string[],
  slotMode: "auto" | "preferred" = "preferred",
): string | null {
  const cleanedAvailable = availableDates.map((d) => d.trim()).filter(Boolean);
  if (cleanedAvailable.length === 0) return null;

  const available = new Set(cleanedAvailable);
  for (const preferred of preferredDates) {
    if (available.has(preferred.trim())) {
      return preferred.trim();
    }
  }

  if (slotMode === "auto" || preferredDates.length === 0) {
    return cleanedAvailable[0] ?? null;
  }
  return null;
}

async function dismissPopups(page: Page): Promise<void> {
  const closeSelectors = [
    '.modal.show button:has-text("Close")',
    '.modal.show button:has-text("OK")',
    '.modal.show button:has-text("I Understand")',
    '.modal.show button:has-text("Accept")',
    '.modal.show [aria-label="Close"]',
    '.modal.show button.close',
    '[role="dialog"] button:has-text("Close")',
    '[role="dialog"] button:has-text("OK")',
    '[role="dialog"] [aria-label="Close"]',
  ];

  for (let round = 0; round < 3; round++) {
    let closedAny = false;
    for (const sel of closeSelectors) {
      const btn = page.locator(sel).first();
      if ((await btn.count()) > 0 && (await btn.isVisible().catch(() => false))) {
        await btn.click({ timeout: 2_000 }).catch(() => undefined);
        await page.waitForTimeout(300);
        closedAny = true;
      }
    }
    if (!closedAny) break;
  }
}

async function clickFirstVisible(page: Page, selectors: string[]): Promise<boolean> {
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
      await loc.click({ timeout: 5_000 }).catch(() => undefined);
      return true;
    }
  }
  return false;
}

async function inspectPageBlocker(page: Page): Promise<string | null> {
  try {
    const bodyText = await page.evaluate(() => document.body?.innerText ?? "");
    const title = await page.title();
    const combined = `${title}\n${bodyText}`;

    if (/12[:.]?00\s*pm|not\s*open|outside\s*schedule|slot.*closed|try\s*again\s*at/i.test(combined)) {
      return "Stuck at portal notice: 12 PM / booking window closed. Click Resume or Restart when open.";
    }
    if (/502|503|bad\s*gateway|service\s*unavailable|under\s*maintenance/i.test(combined)) {
      return "Stuck: Portal maintenance or server error. Click Restart to retry.";
    }
  } catch {
    // ignore transient evaluation errors during navigation
  }
  return null;
}

async function isVerificationPending(page: Page): Promise<boolean> {
  try {
    return await page.evaluate(() => {
      const cfInput = document.querySelector<HTMLInputElement>(
        'input[name="cf-turnstile-response"], textarea[name="g-recaptcha-response"]',
      );
      if (cfInput) {
        return cfInput.value.trim().length === 0;
      }
      const text = document.body?.innerText ?? "";
      return /verify\s*you\s*are\s*human|cloudflare/i.test(text);
    });
  } catch {
    return false;
  }
}

async function waitForVerificationOrResume(clientId: number, page: Page): Promise<void> {
  const pending = await isVerificationPending(page);
  if (!pending) return;

  updateClientStatus(
    clientId,
    "manual_action",
    "Verification in browser: auto-continues if passed, or click it & Resume.",
  );
  broadcastSse({
    type: "manual_action_required",
    clientId,
    phone: getClientById(clientId)?.phone ?? "",
    reason: "Verification required in browser",
  });
  broadcastSse({ type: "clients_updated" });

  const session = sessions.get(clientId);
  if (!session || session.aborted) throw new Error("Session stopped");

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearInterval(poll);
      clearTimeout(timer);
      session.continueWaiter = undefined;
      session.continueRejecter = undefined;
      if (err) reject(err);
      else resolve();
    };

    const poll = setInterval(async () => {
      if (session.aborted) {
        finish(new Error("Stopped by operator"));
        return;
      }
      const stillPending = await isVerificationPending(page);
      if (!stillPending) {
        finish();
      }
    }, 800);

    const timer = setTimeout(() => finish(new Error("Timed out waiting for verification")), 600_000);
    session.continueWaiter = () => finish();
    session.continueRejecter = (err: Error) => finish(err);
  });
}

function rejectPendingWaiters(session: ActiveSession, reason: string) {
  if (session.otpRejecter) {
    const rej = session.otpRejecter;
    session.otpWaiter = undefined;
    session.otpRejecter = undefined;
    rej(new Error(reason));
  }
  if (session.continueRejecter) {
    const rej = session.continueRejecter;
    session.continueWaiter = undefined;
    session.continueRejecter = undefined;
    rej(new Error(reason));
  }
}

export function deliverOtpToSession(clientId: number, otp: string): boolean {
  const session = sessions.get(clientId);
  if (!session?.otpWaiter) return false;
  const resolve = session.otpWaiter;
  session.otpWaiter = undefined;
  session.otpRejecter = undefined;
  resolve(otp);
  return true;
}

export function waitForClientOtp(clientId: number, timeoutMs = 180_000): Promise<string> {
  const client = getClientById(clientId);
  if (!client) return Promise.reject(new Error("Client not found"));

  if (client.latestOtp && client.latestOtpAt) {
    const ageMs = Date.now() - new Date(client.latestOtpAt).getTime();
    if (ageMs <= 3 * 60_000) {
      return Promise.resolve(client.latestOtp);
    }
  }

  updateClientStatus(clientId, "waiting_otp", "Step 4/9: Waiting for OTP from app or manual paste");
  broadcastSse({ type: "clients_updated" });

  return new Promise((resolve, reject) => {
    const session = sessions.get(clientId);
    if (!session || session.aborted) {
      reject(new Error("Session stopped"));
      return;
    }

    const timer = setTimeout(() => {
      session.otpWaiter = undefined;
      session.otpRejecter = undefined;
      reject(new Error("Timed out waiting for OTP"));
    }, timeoutMs);

    session.otpWaiter = (otp: string) => {
      clearTimeout(timer);
      resolve(otp);
    };
    session.otpRejecter = (err: Error) => {
      clearTimeout(timer);
      reject(err);
    };
  });
}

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
    if (!session || session.aborted) {
      reject(new Error("Session stopped"));
      return;
    }

    const timer = setTimeout(() => {
      session.continueWaiter = undefined;
      session.continueRejecter = undefined;
      reject(new Error("Timed out waiting for manual action"));
    }, timeoutMs);

    session.continueWaiter = () => {
      clearTimeout(timer);
      resolve();
    };
    session.continueRejecter = (err: Error) => {
      clearTimeout(timer);
      reject(err);
    };
  });
}

export function resumeClientSession(clientId: number): boolean {
  const session = sessions.get(clientId);
  if (!session?.continueWaiter) return false;
  const resolve = session.continueWaiter;
  session.continueWaiter = undefined;
  session.continueRejecter = undefined;
  resolve();
  return true;
}

export async function startClientSession(clientId: number): Promise<void> {
  const client = getClientById(clientId);
  if (!client) throw new Error("Client not found");

  await closeClientSession(clientId);

  updateClientStatus(clientId, "logging_in", "Step 1/9: Opening IVAC portal & closing popups...");
  broadcastSse({ type: "clients_updated" });

  try {
    const browser = await ensureBrowser();
    const context = await browser.newContext({ viewport: null });
    const page = await context.newPage();
    const session: ActiveSession = { context, page, aborted: false };
    sessions.set(clientId, session);

    context.on("close", () => {
      rejectPendingWaiters(session, "Browser closed");
      sessions.delete(clientId);
    });

    await page.goto(IVAC_PORTAL_URL, { waitUntil: "domcontentloaded", timeout: 30_000 });
    if (session.aborted) return;

    await dismissPopups(page);

    const blocker = await inspectPageBlocker(page);
    if (blocker) {
      await waitForContinue(clientId, blocker);
      if (session.aborted) return;
    }

    // Step 2: Click Sign In button if on landing page
    updateClientStatus(clientId, "logging_in", "Step 2/9: Opening Sign In & filling credentials...");
    broadcastSse({ type: "clients_updated" });

    await clickFirstVisible(page, [
      'a:has-text("Sign In")',
      'button:has-text("Sign In")',
      'a:has-text("Login")',
      'button:has-text("Login")',
    ]);
    await page.waitForTimeout(500);
    await dismissPopups(page);

    const password = getClientPassword(clientId) ?? "";
    const phoneInput = page
      .locator('input[type="tel"], input[name*="mobile" i], input[name*="phone" i], input[id*="mobile" i]')
      .first();
    const passInput = page.locator('input[type="password"]').first();

    if ((await phoneInput.count()) > 0 && (await passInput.count()) > 0) {
      await phoneInput.fill(client.phone);
      if (password) await passInput.fill(password);
    } else {
      await waitForContinue(
        clientId,
        "Paused at Step 2/9: Login inputs not found. Open login form in browser, then click Resume.",
      );
      if (session.aborted) return;
    }

    // Step 3: Verification (auto-passes if Turnstile completes, or operator clicks it)
    await waitForVerificationOrResume(clientId, page);
    if (session.aborted) return;

    updateClientStatus(clientId, "logging_in", "Step 3/9: Submitting Sign In...");
    broadcastSse({ type: "clients_updated" });

    await clickFirstVisible(page, [
      'button:has-text("Sign In Now")',
      'button:has-text("Sign In")',
      'button[type="submit"]',
    ]);
    await page.waitForTimeout(1_000);

    // Step 4: Verify OTP
    const otp = await waitForClientOtp(clientId);
    if (session.aborted) return;

    const otpInput = page
      .locator('input[name*="otp" i], input[id*="otp" i], input[placeholder*="otp" i]')
      .first();
    if ((await otpInput.count()) > 0) {
      await otpInput.fill(otp);
      await clickFirstVisible(page, [
        'button:has-text("Verify")',
        'button:has-text("Submit")',
        'button[type="submit"]',
      ]);
      await page.waitForTimeout(1_200);
    } else {
      await waitForContinue(
        clientId,
        `Step 4/9: OTP ${otp} received. Enter/verify OTP in browser if needed, then click Resume.`,
      );
      if (session.aborted) return;
    }

    // Step 5: Post-login popups -> Take Your Appointment -> Next Step -> Confirm & Continue
    updateClientStatus(clientId, "logged_in", "Step 5/9: Closing popups & starting appointment...");
    broadcastSse({ type: "clients_updated" });

    await dismissPopups(page);
    await clickFirstVisible(page, [
      'a:has-text("Take Your Appointment")',
      'button:has-text("Take Your Appointment")',
      'a:has-text("Appointment")',
      'button:has-text("Appointment")',
    ]);
    await page.waitForTimeout(800);
    await clickFirstVisible(page, ['button:has-text("Next Step")', 'a:has-text("Next Step")']);
    await page.waitForTimeout(600);
    await clickFirstVisible(page, [
      'button:has-text("Confirm and Continue")',
      'button:has-text("Confirm & Continue")',
    ]);
    await page.waitForTimeout(800);

    // Step 6: Upload PDFs -> Confirm info -> Save and Continue
    const existingPdfs = client.pdfs.map((p) => p.storedPath).filter((p) => p && fs.existsSync(p));
    if (existingPdfs.length > 0) {
      updateClientStatus(
        clientId,
        "logged_in",
        `Step 6/9: Uploading ${existingPdfs.length} PDF(s)...`,
      );
      broadcastSse({ type: "clients_updated" });

      const fileInput = page.locator('input[type="file"]').first();
      if ((await fileInput.count()) > 0) {
        await fileInput.setInputFiles(existingPdfs);
        await page.waitForTimeout(1_000);
      }

      const confirmBox = page.locator('input[type="checkbox"]').first();
      if ((await confirmBox.count()) > 0 && !(await confirmBox.isChecked().catch(() => false))) {
        await confirmBox.check().catch(() => undefined);
      }

      await clickFirstVisible(page, [
        'button:has-text("Save and Continue")',
        'button:has-text("Save & Continue")',
      ]);
      await page.waitForTimeout(1_000);
    }

    // Step 7: Auto-select IVAC Center populated from PDF & Confirm
    updateClientStatus(
      clientId,
      "selecting_slot",
      "Step 7/9: Selecting auto-loaded IVAC Center...",
    );
    broadcastSse({ type: "clients_updated" });

    const centerSelect = page.locator('select[name*="center" i], select[id*="center" i], select').first();
    if ((await centerSelect.count()) > 0) {
      const options = await centerSelect.locator("option").all();
      for (const opt of options) {
        const val = (await opt.getAttribute("value")) ?? "";
        if (val.trim()) {
          await centerSelect.selectOption(val).catch(() => undefined);
          break;
        }
      }
      await page.waitForTimeout(400);
      await clickFirstVisible(page, [
        'button:has-text("Confirm")',
        'button:has-text("Continue")',
      ]);
      await page.waitForTimeout(800);
    }

    // Step 8: Date selection & availability retry loop
    updateClientStatus(
      clientId,
      "selecting_slot",
      "Step 8/9: Checking available dates & retrying empty slots...",
    );
    broadcastSse({ type: "clients_updated" });

    const dateSelect = page.locator('select[name*="date" i], select[id*="date" i]').first();
    if ((await dateSelect.count()) > 0) {
      const dateVals: string[] = [];
      for (const opt of await dateSelect.locator("option").all()) {
        const val = ((await opt.getAttribute("value")) ?? "").trim();
        if (val) dateVals.push(val);
      }

      for (const candidateDate of dateVals) {
        if (session.aborted) return;
        updateClientStatus(
          clientId,
          "selecting_slot",
          `Step 8/9: Trying slot date ${candidateDate}...`,
          candidateDate,
        );
        broadcastSse({ type: "clients_updated" });

        await dateSelect.selectOption(candidateDate).catch(() => undefined);
        await clickFirstVisible(page, [
          'button:has-text("Continue Booking")',
          'button:has-text("Submit")',
          'button:has-text("Check")',
        ]);
        await page.waitForTimeout(1_500);

        const pageText = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
        const slotEmpty = /no\s*slot|slot.*not\s*available|empty|unavailable|full/i.test(pageText);
        if (!slotEmpty) {
          break;
        }
      }
    }

    // Step 9: Pause at Payment for human operator
    await waitForContinue(
      clientId,
      "Step 9/9: Ready at Payment / final confirmation. Complete payment in browser, then click Done.",
    );
  } catch (err) {
    const session = sessions.get(clientId);
    if (session?.aborted) {
      return;
    }
    const message = err instanceof Error ? err.message : "Failed to run Playwright session";
    updateClientStatus(clientId, "failed", `Failed: ${message}`);
    broadcastSse({ type: "clients_updated" });
  }
}

export async function pauseClientSession(clientId: number): Promise<void> {
  const session = sessions.get(clientId);
  if (!session) {
    updateClientStatus(clientId, "manual_action", "Paused by operator (no active browser)");
    broadcastSse({ type: "clients_updated" });
    return;
  }
  updateClientStatus(clientId, "manual_action", "Paused by operator. Click Resume to continue.");
  broadcastSse({ type: "clients_updated" });
}

export async function continueClientSession(clientId: number): Promise<void> {
  const client = getClientById(clientId);
  if (!client) throw new Error("Client not found");

  const session = sessions.get(clientId);
  if (!session) {
    await startClientSession(clientId);
    return;
  }

  await session.page.bringToFront().catch(() => undefined);

  if (resumeClientSession(clientId)) {
    return;
  }

  updateClientStatus(clientId, "selecting_slot", "Resumed in active browser session");
  broadcastSse({ type: "clients_updated" });
}

export async function stopClientSession(clientId: number): Promise<void> {
  const session = sessions.get(clientId);
  if (session) {
    session.aborted = true;
    rejectPendingWaiters(session, "Stopped by operator");
    await session.context.close().catch(() => undefined);
    sessions.delete(clientId);
  }
  updateClientStatus(clientId, "stopped", "Stopped by operator");
  broadcastSse({ type: "clients_updated" });
}

export async function restartClientSession(clientId: number): Promise<void> {
  await stopClientSession(clientId);
  await startClientSession(clientId);
}

export async function closeClientSession(clientId: number): Promise<void> {
  const session = sessions.get(clientId);
  if (!session) return;
  session.aborted = true;
  rejectPendingWaiters(session, "Session closed");
  await session.context.close().catch(() => undefined);
  sessions.delete(clientId);
}
