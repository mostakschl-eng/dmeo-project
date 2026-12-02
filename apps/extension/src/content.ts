import type { TabAutomationSession } from "./background";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function safeSendMessage<T = unknown>(msg: unknown): Promise<T | null> {
  try {
    return (await chrome.runtime.sendMessage(msg)) as T;
  } catch {
    return null;
  }
}

function isVisible(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(el);
  return (
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    el.offsetWidth > 0 &&
    el.offsetHeight > 0
  );
}

function setNativeValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (setter) setter.call(input, value);
  else input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function findButtonByText(texts: string[]): HTMLElement | null {
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>("button, a, [role='button']"),
  );
  for (const label of texts) {
    const lower = label.toLowerCase();
    for (const el of candidates) {
      if (!isVisible(el)) continue;
      if ((el as HTMLButtonElement).disabled) continue;
      const text = (el.innerText || el.textContent || "").trim().toLowerCase();
      if (text === lower || text.includes(lower)) {
        return el;
      }
    }
  }
  return null;
}

function dismissPopups(): boolean {
  const closeSelectors = [
    '[role="dialog"] [aria-label*="close" i]',
    '[aria-modal="true"] [aria-label*="close" i]',
    '.modal.show [aria-label*="close" i]',
    '.modal.show button.close',
    '.modal.show button.btn-close',
    '[role="dialog"] button',
    '[aria-modal="true"] button',
    '.modal.show button',
    '.modal[style*="display: block"] button',
    'button[aria-label*="close" i]',
    'button.close',
    'button.btn-close',
  ];

  const closeKeywords = ["×", "✕", "✖", "close", "ok", "i understand", "accept", "got it"];
  let closedTotal = false;

  for (let round = 0; round < 5; round++) {
    let closedAny = false;
    for (const sel of closeSelectors) {
      const matches = Array.from(document.querySelectorAll<HTMLElement>(sel));
      // Iterate from last to first so topmost stacked modals close first
      for (let i = matches.length - 1; i >= 0; i--) {
        const btn = matches[i];
        if (!isVisible(btn) || (btn as HTMLButtonElement).disabled) continue;

        const text = (btn.innerText || btn.textContent || "").trim().toLowerCase();
        const aria = (btn.getAttribute("aria-label") || "").trim().toLowerCase();
        const isExplicitClose =
          sel.includes("close") ||
          aria.includes("close") ||
          closeKeywords.some((k) => text === k || (text.length <= 20 && text.includes(k))) ||
          (text === "" && btn.querySelector("svg") !== null && (sel.includes("dialog") || sel.includes("modal")));

        if (isExplicitClose) {
          btn.click();
          closedAny = true;
          closedTotal = true;
          break;
        }
      }
      if (closedAny) break;
    }

    if (!closedAny) {
      // Fallback: any standalone × / ✕ button anywhere on screen
      const allBtns = Array.from(document.querySelectorAll<HTMLElement>("button, [role='button']"));
      for (let i = allBtns.length - 1; i >= 0; i--) {
        const btn = allBtns[i];
        if (!isVisible(btn)) continue;
        const text = (btn.innerText || btn.textContent || "").trim();
        if (text === "×" || text === "✕" || text === "✖") {
          btn.click();
          closedAny = true;
          closedTotal = true;
          break;
        }
      }
    }

    if (!closedAny) break;
  }

  return closedTotal;
}

function hasPendingTurnstileOrCaptcha(): boolean {
  const turnstileInput = document.querySelector<HTMLInputElement>(
    'input[name="cf-turnstile-response"]',
  );
  if (turnstileInput && isVisible(turnstileInput.parentElement)) {
    return !turnstileInput.value.trim();
  }
  const iframes = Array.from(document.querySelectorAll<HTMLIFrameElement>("iframe"));
  for (const frame of iframes) {
    if (!isVisible(frame)) continue;
    const src = (frame.src || "").toLowerCase();
    if (
      src.includes("turnstile") ||
      src.includes("challenges.cloudflare.com") ||
      src.includes("recaptcha") ||
      src.includes("hcaptcha")
    ) {
      if (turnstileInput && turnstileInput.value.trim()) return false;
      return true;
    }
  }
  return false;
}

async function updateStatus(
  clientId: number,
  status: string,
  statusNote: string,
  selectedDate?: string,
): Promise<void> {
  await safeSendMessage({
    type: "UPDATE_STATUS",
    clientId,
    status,
    statusNote,
    selectedDate,
  });
}

async function runAutomation(): Promise<void> {
  const res = await safeSendMessage<{ session: TabAutomationSession | null }>({
    type: "GET_TAB_SESSION",
  });
  const session = res?.session;
  if (!session || !session.active) return;

  let filledCredentials = false;
  let filledOtp = false;
  let uploadedPdfs = false;
  let selectedCenter = false;
  const triedDates = new Set<string>();
  let lastStatusNote = "";
  let lastProgressAt = Date.now();

  const report = async (status: string, note: string, selectedDate?: string) => {
    if (note === lastStatusNote) return;
    lastStatusNote = note;
    lastProgressAt = Date.now();
    await updateStatus(session.clientId, status, note, selectedDate);
  };

  while (true) {
    const check = await safeSendMessage<{ session: TabAutomationSession | null }>({
      type: "GET_TAB_SESSION",
    });
    if (!check?.session?.active) break;
    if (check.session.paused) {
      await sleep(1_000);
      continue;
    }

    if (dismissPopups()) {
      await sleep(400);
      continue;
    }

    // Pause automatically while Cloudflare Turnstile / CAPTCHA is incomplete
    if (hasPendingTurnstileOrCaptcha()) {
      await report(
        "manual_action",
        "Verification in browser: complete check to auto-continue",
      );
      await sleep(1_200);
      continue;
    }

    // Step 9: Payment stop check (run before slot/button steps so dashboard updates immediately)
    const bodyText = (document.body?.innerText || "").toLowerCase();
    if (
      bodyText.includes("payment & final confirmation") ||
      bodyText.includes("slot reserved") ||
      bodyText.includes("complete payment") ||
      bodyText.includes("pay now") ||
      bodyText.includes("bkash") ||
      bodyText.includes("nagad") ||
      (bodyText.includes("payment") && bodyText.includes("bdt"))
    ) {
      await report("manual_action", "Step 9/9: Payment page reached — complete payment in browser.");
      await safeSendMessage({ type: "END_TAB_SESSION" });
      break;
    }

    // Check post-login / booking flow buttons BEFORE landing Sign In
    const postLoginBtn = findButtonByText([
      "Take Your Appointment",
      "Take Appointment",
      "Next Step",
      "Confirm and Continue",
      "Confirm & Continue",
    ]);
    if (postLoginBtn) {
      await report("logged_in", `Step 5/9: Clicking ${postLoginBtn.innerText.trim()}...`);
      postLoginBtn.click();
      await sleep(1_000);
      continue;
    }

    // Step 1-3: Landing -> Sign In -> Credentials
    const passInput = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[type="password"]'),
    ).find(isVisible);
    const phoneInput = Array.from(
      document.querySelectorAll<HTMLInputElement>(
        'input[type="tel"], input[placeholder*="01"], input[name*="contact" i], input[id*="contact" i], input[name*="mobile" i], input[name*="phone" i], input[id*="mobile" i], input[id*="phone" i]',
      ),
    ).find(isVisible);

    if (!passInput && !phoneInput && !filledCredentials) {
      const signInBtn = findButtonByText(["Sign In", "Login"]);
      if (signInBtn) {
        await report("logging_in", "Step 2/9: Opening Sign In...");
        signInBtn.click();
        await sleep(900);
        continue;
      }
    }

    if (phoneInput && passInput && !filledCredentials) {
      await report("logging_in", "Step 2/9: Filling phone & password...");
      setNativeValue(phoneInput, session.phone);
      setNativeValue(passInput, session.password);
      filledCredentials = true;
      await sleep(500);
      if (!hasPendingTurnstileOrCaptcha()) {
        await report("logging_in", "Step 3/9: Submitting Sign In...");
        const submitBtn = findButtonByText(["Sign In Now", "Sign In", "Login", "Submit"]);
        submitBtn?.click();
        await sleep(1_200);
      }
      continue;
    }

    // Step 4: Verify OTP (supports both 6-box single-digit inputs and single OTP input)
    const otpBoxes = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[maxlength="1"], input[data-otp-input]'),
    ).filter(isVisible);
    const singleOtpInput = Array.from(
      document.querySelectorAll<HTMLInputElement>(
        'input[name*="otp" i], input[id*="otp" i], input[placeholder*="otp" i]',
      ),
    ).find(isVisible);

    if ((otpBoxes.length >= 4 || singleOtpInput) && !filledOtp) {
      await report("waiting_otp", "Step 4/9: Waiting for OTP from Android app / Supabase...");
      const otpRes = await safeSendMessage<{ otp: string | null }>({
        type: "GET_LATEST_OTP",
        phoneNormalized: session.phoneNormalized,
      });

      if (otpRes?.otp) {
        const otp = otpRes.otp.trim();
        if (otpBoxes.length >= 4) {
          const digits = otp.slice(0, otpBoxes.length);
          for (let i = 0; i < digits.length; i++) {
            setNativeValue(otpBoxes[i], digits[i] ?? "");
          }
        } else if (singleOtpInput) {
          setNativeValue(singleOtpInput, otp);
        }
        filledOtp = true;
        await sleep(400);
        const verifyBtn = findButtonByText(["Verify OTP", "Verify", "Submit OTP", "Submit"]);
        verifyBtn?.click();
        await report("logged_in", "Step 5/9: OTP submitted, closing popups...");
        await sleep(1_200);
      } else {
        await sleep(1_500);
      }
      continue;
    }

    // Step 6: Upload PDFs -> Verification -> Confirm checkbox -> Confirm All Info -> Save & Continue
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (fileInput && !uploadedPdfs) {
      if (session.pdfs.length === 0) {
        await report(
          "manual_action",
          "Paused at Step 6/9: No PDF attached. Upload PDF in browser to continue.",
        );
        await sleep(1_500);
        continue;
      }

      await report("logged_in", `Step 6/9: Uploading ${session.pdfs.length} PDF(s)...`);
      const pdfRes = await safeSendMessage<{
        files: Array<{ name: string; base64: string }>;
      }>({
        type: "FETCH_CLIENT_PDFS",
        pdfs: session.pdfs,
      });

      if (pdfRes?.files?.length) {
        const dt = new DataTransfer();
        for (const f of pdfRes.files) {
          const bin = atob(f.base64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          dt.items.add(new File([bytes], f.name, { type: "application/pdf" }));
        }
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
        uploadedPdfs = true;
        await sleep(1_200);
      }
      continue;
    }

    // If PDF was just uploaded and confirmation checkbox / button is visible
    if (uploadedPdfs) {
      const confirmBox = Array.from(
        document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
      ).find(isVisible);
      if (confirmBox && !confirmBox.checked) {
        confirmBox.click();
        await sleep(300);
      }
    }

    // Step 7: Select Mission & IVAC Center (native <select> or custom dropdown)
    if (!selectedCenter) {
      const centerSelect = Array.from(
        document.querySelectorAll<HTMLSelectElement>(
          'select[name*="center" i], select[id*="center" i]',
        ),
      ).find(isVisible);
      if (centerSelect) {
        if (!centerSelect.value) {
          const firstOpt = Array.from(centerSelect.options).find((o) => o.value.trim());
          if (firstOpt) {
            centerSelect.value = firstOpt.value;
            centerSelect.dispatchEvent(new Event("change", { bubbles: true }));
          }
        }
        selectedCenter = true;
        await report("selecting_slot", "Step 7/9: Selecting IVAC Center...");
        await sleep(400);
      } else {
        const dropdownBtn = findButtonByText(["Select IVAC center"]);
        if (dropdownBtn) {
          await report("selecting_slot", "Step 7/9: Selecting IVAC Center...");
          dropdownBtn.click();
          await sleep(400);
          const option = findButtonByText(["IVAC,"]);
          option?.click();
          selectedCenter = true;
          await sleep(400);
        }
      }
    }

    // Step 8: Date selection (native <select> OR calendar grid) + empty-slot retry
    const dateSelect = Array.from(
      document.querySelectorAll<HTMLSelectElement>('select[name*="date" i], select[id*="date" i]'),
    ).find(isVisible);
    if (dateSelect) {
      const options = Array.from(dateSelect.options)
        .map((o) => o.value.trim())
        .filter(Boolean);
      const ordered =
        session.slotMode === "preferred" && session.preferredDates.length > 0
          ? [
              ...session.preferredDates.filter((d) => options.includes(d)),
              ...options.filter((d) => !session.preferredDates.includes(d)),
            ]
          : options;
      const nextDate = ordered.find((d) => !triedDates.has(d));
      if (nextDate) {
        triedDates.add(nextDate);
        dateSelect.value = nextDate;
        dateSelect.dispatchEvent(new Event("change", { bubbles: true }));
        await report("selecting_slot", `Step 8/9: Trying slot date ${nextDate}...`, nextDate);
        await sleep(500);
        if (!hasPendingTurnstileOrCaptcha()) {
          const bookBtn = findButtonByText(["Continue Booking", "Submit", "Check"]);
          bookBtn?.click();
          await sleep(1_200);
        }
        continue;
      }
    } else {
      const dayButtons = Array.from(
        document.querySelectorAll<HTMLButtonElement>(
          'button[data-date]:not([disabled]), [role="gridcell"]:not([aria-disabled="true"]) button:not([disabled]), .calendar-day:not([disabled]), .cal-day:not([disabled])',
        ),
      ).filter(isVisible);
      const getLabel = (btn: HTMLButtonElement) =>
        (btn.getAttribute("data-date") || btn.innerText || "").trim();
      const orderedButtons =
        session.slotMode === "preferred" && session.preferredDates.length > 0
          ? [
              ...dayButtons.filter((b) => session.preferredDates.includes(getLabel(b))),
              ...dayButtons.filter((b) => !session.preferredDates.includes(getLabel(b))),
            ]
          : dayButtons;
      const nextDay = orderedButtons.find((btn) => {
        const label = getLabel(btn);
        return label && !triedDates.has(label);
      });
      if (nextDay) {
        const label = getLabel(nextDay);
        triedDates.add(label);
        await report("selecting_slot", `Step 8/9: Trying calendar date ${label}...`, label);
        nextDay.click();
        await sleep(500);
        if (!hasPendingTurnstileOrCaptcha()) {
          const bookBtn = findButtonByText(["Continue Booking", "Submit", "Check"]);
          bookBtn?.click();
          await sleep(1_200);
        }
        continue;
      }
    }

    // Advance standard step buttons (Steps 5, 6, 7)
    const nextBtn = findButtonByText([
      "Take Your Appointment",
      "Take Appointment",
      "Next Step",
      "Confirm and Continue",
      "Confirm & Continue",
      "Confirm All Information is Correct",
      "Save and Continue",
      "Save & Continue",
      "Confirm Mission & IVAC Center",
      "Continue Booking",
    ]);
    if (nextBtn) {
      nextBtn.click();
      lastProgressAt = Date.now();
      await sleep(1_200);
      continue;
    }

    if (Date.now() - lastProgressAt > 12_000) {
      await report("manual_action", "Needs manual input in browser");
    }

    await sleep(1_200);
  }
}

void runAutomation().catch(() => {
  // ignore extension reload / closed-tab messaging errors
});
