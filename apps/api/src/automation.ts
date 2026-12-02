import fs from "node:fs";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { UPLOADS_DIR, getClientById, getClientPassword, updateClientStatus } from "./db.js";
import { broadcastSse } from "./events.js";
import { downloadPdfFromSupabase } from "./supabase.js";

function getPortalUrl(): string {
  return process.env.IVAC_PORTAL_URL?.trim() || "https://appointment.ivacbd.com/";
}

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
  const headless = process.env.PLAYWRIGHT_HEADLESS === "true";
  const args = ["--start-maximized"];
  try {
    sharedBrowser = await chromium.launch({ headless, args });
    return sharedBrowser;
  } catch (err) {
    // On a fresh PC without downloaded Playwright Chromium, fall back to Edge or Chrome
    for (const channel of ["msedge", "chrome"] as const) {
      try {
        sharedBrowser = await chromium.launch({ channel, headless, args });
        return sharedBrowser;
      } catch {
        // try next browser channel
      }
    }
    throw err;
  }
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
    '[role="dialog"] [aria-label*="close" i]',
    '[role="dialog"] button:has-text("×")',
    '[role="dialog"] button:has-text("✕")',
    '[role="dialog"] button:has-text("Close")',
    '[role="dialog"] button:has-text("OK")',
    '[role="dialog"] button:has-text("I Understand")',
    '[role="dialog"] button:has-text("Accept")',
    '.modal.show [aria-label*="close" i]',
    '.modal.show button:has-text("×")',
    '.modal.show button.close',
    '.modal.show button:has-text("Close")',
    '.modal.show button:has-text("OK")',
    '.modal.show button:has-text("I Understand")',
    '.modal.show button:has-text("Accept")',
    'button[aria-label*="close" i]',
    'button:has-text("×")',
    'button:has-text("✕")',
  ];

  for (let round = 0; round < 5; round++) {
    let closedAny = false;
    for (const sel of closeSelectors) {
      const matches = page.locator(sel);
      const count = await matches.count();
      // Iterate from last to first so topmost stacked modals (e.g. Important Notice over Advisory) close first
      for (let i = count - 1; i >= 0; i--) {
        const btn = matches.nth(i);
        if (await btn.isVisible().catch(() => false)) {
          const clicked = await btn
            .click({ timeout: 1_500 })
            .then(() => true)
            .catch(() => false);
          if (clicked) {
            await page.waitForTimeout(300);
            closedAny = true;
            break;
          }
        }
      }
      if (closedAny) break;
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

async function waitAndClickFirst(
  page: Page,
  selectors: string[],
  timeoutMs = 8_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const sel of selectors) {
      const loc = page.locator(sel).first();
      if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
        const enabled = await loc.isEnabled().catch(() => true);
        if (enabled) {
          await loc.click({ timeout: 5_000 }).catch(() => undefined);
          return true;
        }
      }
    }
    await page.waitForTimeout(200);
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
      const turnstileWidget = document.querySelector(
        'iframe[src*="turnstile" i], iframe[src*="challenges.cloudflare" i], [class*="turnstile" i], [id*="turnstile" i]',
      );
      const text = document.body?.innerText ?? "";
      if (turnstileWidget) {
        return !/success!/i.test(text);
      }
      if (/verify\s*you\s*are\s*human/i.test(text)) {
        return true;
      }
      if (/cloudflare/i.test(text) && !/success!/i.test(text)) {
        return true;
      }
      return false;
    });
  } catch {
    return false;
  }
}

async function waitForVerificationOrResume(clientId: number, page: Page): Promise<void> {
  const pending = await isVerificationPending(page);
  if (!pending) return;

  await updateClientStatus(
    clientId,
    "manual_action",
    "Verification in browser: auto-continues if passed, or click it & Resume.",
  );
  broadcastSse({
    type: "manual_action_required",
    clientId,
    phone: (await getClientById(clientId))?.phone ?? "",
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

export async function waitForClientOtp(clientId: number, timeoutMs = 180_000): Promise<string> {
  const client = await getClientById(clientId);
  if (!client) throw new Error("Client not found");

  if (client.latestOtp && client.latestOtpAt) {
    const ageMs = Date.now() - new Date(client.latestOtpAt).getTime();
    if (ageMs <= 3 * 60_000) {
      return client.latestOtp;
    }
  }

  await updateClientStatus(clientId, "waiting_otp", "Step 4/9: Waiting for OTP from app or manual paste");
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

export async function waitForContinue(
  clientId: number,
  reason: string,
  timeoutMs = 600_000,
): Promise<void> {
  await updateClientStatus(clientId, "manual_action", reason);
  broadcastSse({
    type: "manual_action_required",
    clientId,
    phone: (await getClientById(clientId))?.phone ?? "",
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
  const client = await getClientById(clientId);
  if (!client) throw new Error("Client not found");

  await closeClientSession(clientId);

  await updateClientStatus(clientId, "logging_in", "Step 1/9: Opening IVAC portal & closing popups...");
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

    await page.goto(getPortalUrl(), { waitUntil: "domcontentloaded", timeout: 30_000 });
    if (session.aborted) return;

    await page.waitForTimeout(400);
    await dismissPopups(page);

    const blocker = await inspectPageBlocker(page);
    if (blocker) {
      await waitForContinue(clientId, blocker);
      if (session.aborted) return;
    }

    // Step 2: Click Sign In button if on landing page
    await updateClientStatus(clientId, "logging_in", "Step 2/9: Opening Sign In & filling credentials...");
    broadcastSse({ type: "clients_updated" });

    await waitAndClickFirst(page, [
      'a:has-text("Sign In")',
      'button:has-text("Sign In")',
      'a:has-text("Login")',
      'button:has-text("Login")',
    ]);
    await page.waitForTimeout(500);
    await dismissPopups(page);

    const password = (await getClientPassword(clientId)) ?? "";
    const phoneInput = page
      .locator(
        'input[type="tel"], input[placeholder*="01"], input[name*="contact" i], input[id*="contact" i], input[name*="mobile" i], input[name*="phone" i], input[id*="mobile" i], input[id*="phone" i]',
      )
      .first();
    const passInput = page.locator('input[type="password"]').first();

    const hasLoginInputs = await phoneInput
      .waitFor({ state: "visible", timeout: 5_000 })
      .then(() => true)
      .catch(() => false);

    if (hasLoginInputs && (await passInput.count()) > 0) {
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

    await waitAndClickFirst(page, [
      'button:has-text("Sign In Now")',
      'button:has-text("Sign In")',
      'button[type="submit"]',
    ]);
    await page.waitForTimeout(800);

    // Step 4: Verify OTP (supports both 6-box single-digit inputs and single OTP input)
    const otp = await waitForClientOtp(clientId);
    if (session.aborted) return;

    const otpBoxes = page.locator('input[maxlength="1"]:visible, input[data-otp-input]:visible');
    const singleOtpInput = page
      .locator('input[name*="otp" i], input[id*="otp" i], input[placeholder*="otp" i]')
      .first();

    // Wait briefly for OTP inputs to appear
    await Promise.race([
      otpBoxes.first().waitFor({ state: "visible", timeout: 5_000 }).catch(() => undefined),
      singleOtpInput.waitFor({ state: "visible", timeout: 5_000 }).catch(() => undefined),
    ]);

    const boxCount = await otpBoxes.count();
    if (boxCount >= 4) {
      const digits = otp.trim().slice(0, boxCount);
      for (let i = 0; i < digits.length; i++) {
        await otpBoxes.nth(i).fill(digits[i] ?? "");
      }
      await waitAndClickFirst(page, [
        'button:has-text("Verify OTP")',
        'button:has-text("Verify")',
        'button:has-text("Submit")',
        'button[type="submit"]',
      ]);
      await page.waitForTimeout(1_000);
    } else if ((await singleOtpInput.count()) > 0) {
      await singleOtpInput.fill(otp);
      await waitAndClickFirst(page, [
        'button:has-text("Verify OTP")',
        'button:has-text("Verify")',
        'button:has-text("Submit")',
        'button[type="submit"]',
      ]);
      await page.waitForTimeout(1_000);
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

    await page.waitForTimeout(400);
    await dismissPopups(page);
    await waitAndClickFirst(page, [
      'a:has-text("Take Your Appointment")',
      'button:has-text("Take Your Appointment")',
      'a:has-text("Appointment")',
      'button:has-text("Appointment")',
    ]);
    await waitAndClickFirst(page, ['button:has-text("Next Step")', 'a:has-text("Next Step")']);
    await waitAndClickFirst(
      page,
      ['button:has-text("Confirm and Continue")', 'button:has-text("Confirm & Continue")'],
      2_500,
    );

    // Step 6: Upload PDFs -> Verification -> Confirm All Information is Correct -> Save and Continue
    const resolvedPdfs = await Promise.all(
      client.pdfs.map((p) => downloadPdfFromSupabase(p.storedPath, UPLOADS_DIR)),
    );
    const existingPdfs = resolvedPdfs.filter((p): p is string => Boolean(p && fs.existsSync(p)));
    if (existingPdfs.length > 0) {
      await updateClientStatus(
        clientId,
        "logged_in",
        `Step 6/9: Uploading ${existingPdfs.length} PDF(s)...`,
      );
      broadcastSse({ type: "clients_updated" });

      const fileInput = page.locator('input[type="file"]').first();
      await fileInput.waitFor({ state: "attached", timeout: 8_000 }).catch(() => undefined);
      if ((await fileInput.count()) > 0) {
        await fileInput.setInputFiles(existingPdfs);
        // Wait for "Uploading..." spinner to finish if present
        await page
          .locator('text=/Uploading\\.\\.\\./i')
          .waitFor({ state: "hidden", timeout: 15_000 })
          .catch(() => undefined);
        await page.waitForTimeout(400);
      }

      // 10.png also has a Cloudflare Turnstile widget
      await waitForVerificationOrResume(clientId, page);
      if (session.aborted) return;

      const confirmBox = page.locator('input[type="checkbox"]').first();
      if ((await confirmBox.count()) > 0 && !(await confirmBox.isChecked().catch(() => false))) {
        await confirmBox.check().catch(() => undefined);
      }

      await waitAndClickFirst(
        page,
        [
          'button:has-text("Confirm All Information is Correct")',
          'button:has-text("Save and Continue")',
          'button:has-text("Save & Continue")',
        ],
        8_000,
      );
      // If "Confirm All Information is Correct" leads to a "Save and Continue" step, click that too
      await waitAndClickFirst(
        page,
        ['button:has-text("Save and Continue")', 'button:has-text("Save & Continue")'],
        2_500,
      );
    } else {
      await waitForContinue(
        clientId,
        "Paused at Step 6/9: No PDF attached for this client. Upload PDF in browser, then click Resume.",
      );
      if (session.aborted) return;
    }

    // Step 7: Select Mission & IVAC Center (supports both native <select> and custom dropdowns)
    updateClientStatus(
      clientId,
      "selecting_slot",
      "Step 7/9: Selecting auto-loaded IVAC Center...",
    );
    broadcastSse({ type: "clients_updated" });

    const centerSelect = page.locator('select[name*="center" i], select[id*="center" i], select').first();
    if ((await centerSelect.count()) > 0 && (await centerSelect.isVisible().catch(() => false))) {
      const options = await centerSelect.locator("option").all();
      for (const opt of options) {
        const val = (await opt.getAttribute("value")) ?? "";
        if (val.trim()) {
          await centerSelect.selectOption(val).catch(() => undefined);
          break;
        }
      }
    } else {
      // Custom dropdown UI (11.png): "Select a mission" / "Select your IVAC center"
      const openedCenter = await waitAndClickFirst(
        page,
        [
          'button:has-text("Select IVAC center")',
          '[role="combobox"]:has-text("Select IVAC")',
          'div[role="button"]:has-text("Select IVAC")',
          'text="Select IVAC center"',
        ],
        4_000,
      );
      if (openedCenter) {
        await page.waitForTimeout(300);
        await waitAndClickFirst(
          page,
          ['[role="option"]', 'button:has-text("IVAC,")', 'li:has-text("IVAC,")', 'div:text-matches("^IVAC,", "i")'],
          4_000,
        );
      }
    }

    await waitAndClickFirst(page, [
      'button:has-text("Confirm Mission & IVAC Center")',
      'button:has-text("Confirm")',
      'button:has-text("Continue")',
    ]);
    await page.waitForTimeout(600);

    // Step 8: Date selection (supports both native <select> and calendar grid) & Verification
    updateClientStatus(
      clientId,
      "selecting_slot",
      "Step 8/9: Checking available dates & retrying empty slots...",
    );
    broadcastSse({ type: "clients_updated" });

    const dateSelect = page.locator('select[name*="date" i], select[id*="date" i]').first();
    if ((await dateSelect.count()) > 0 && (await dateSelect.isVisible().catch(() => false))) {
      const dateVals: string[] = [];
      for (const opt of await dateSelect.locator("option").all()) {
        const val = ((await opt.getAttribute("value")) ?? "").trim();
        if (val) dateVals.push(val);
      }

      const orderedDates =
        client.slotMode === "preferred" && client.preferredDates.length > 0
          ? [
              ...client.preferredDates.filter((d) => dateVals.includes(d)),
              ...dateVals.filter((d) => !client.preferredDates.includes(d)),
            ]
          : dateVals;

      for (const candidateDate of orderedDates) {
        if (session.aborted) return;
        updateClientStatus(
          clientId,
          "selecting_slot",
          `Step 8/9: Trying slot date ${candidateDate}...`,
          candidateDate,
        );
        broadcastSse({ type: "clients_updated" });

        await dateSelect.selectOption(candidateDate).catch(() => undefined);
        await waitForVerificationOrResume(clientId, page);
        if (session.aborted) return;

        await waitAndClickFirst(page, [
          'button:has-text("Continue Booking")',
          'button:has-text("Submit")',
          'button:has-text("Check")',
        ]);
        await page.waitForTimeout(1_000);

        const pageText = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
        const slotEmpty = /no\s*slot|slot.*not\s*available|empty|unavailable|full/i.test(pageText);
        if (!slotEmpty) {
          break;
        }
      }
    } else {
      // Calendar grid UI (12.png): clickable day buttons/cells
      const dayButtons = page.locator(
        'button[data-date]:not([disabled]), [role="gridcell"]:not([aria-disabled="true"]) button:not([disabled]), .calendar-day:not([disabled]), button:not([disabled]):text-matches("^([1-9]|[12][0-9]|3[01])$")',
      );
      await dayButtons.first().waitFor({ state: "visible", timeout: 6_000 }).catch(() => undefined);
      const dayCount = await dayButtons.count();
      for (let i = 0; i < dayCount; i++) {
        if (session.aborted) return;
        const btn = dayButtons.nth(i);
        const label = ((await btn.innerText().catch(() => "")) || (await btn.getAttribute("data-date")) || "").trim();
        updateClientStatus(
          clientId,
          "selecting_slot",
          `Step 8/9: Trying calendar date ${label}...`,
          label,
        );
        broadcastSse({ type: "clients_updated" });

        await btn.click({ timeout: 3_000 }).catch(() => undefined);
        // 12.png also has a Cloudflare Turnstile widget
        await waitForVerificationOrResume(clientId, page);
        if (session.aborted) return;

        await waitAndClickFirst(page, [
          'button:has-text("Continue Booking")',
          'button:has-text("Submit")',
          'button:has-text("Check")',
        ]);
        await page.waitForTimeout(1_000);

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
    await updateClientStatus(clientId, "failed", `Failed: ${message}`);
    broadcastSse({ type: "clients_updated" });
  }
}

export async function pauseClientSession(clientId: number): Promise<void> {
  const session = sessions.get(clientId);
  if (!session) {
    await updateClientStatus(clientId, "manual_action", "Paused by operator (no active browser)");
    broadcastSse({ type: "clients_updated" });
    return;
  }
  await updateClientStatus(clientId, "manual_action", "Paused by operator. Click Resume to continue.");
  broadcastSse({ type: "clients_updated" });
}

export async function continueClientSession(clientId: number): Promise<void> {
  const client = await getClientById(clientId);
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

  await updateClientStatus(clientId, "selecting_slot", "Resumed in active browser session");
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
  await updateClientStatus(clientId, "stopped", "Stopped by operator");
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

export async function closeSharedBrowser(): Promise<void> {
  if (sharedBrowser) {
    await sharedBrowser.close().catch(() => undefined);
    sharedBrowser = null;
  }
}
