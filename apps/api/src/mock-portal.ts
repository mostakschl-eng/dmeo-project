import http from "node:http";
import { pathToFileURL } from "node:url";

export interface MockPortalState {
  popupsClosedPreLogin: number;
  signedInPhone: string | null;
  otpSubmitted: string | null;
  popupsClosedPostLogin: number;
  tookAppointment: boolean;
  clickedNextStep: boolean;
  clickedConfirmAndContinue: boolean;
  uploadedFiles: string[];
  clickedConfirmInfo: boolean;
  clickedSaveAndContinue: boolean;
  selectedCenter: string | null;
  clickedConfirmCenter: boolean;
  triedDates: string[];
  reachedPayment: boolean;
}

const DEMO_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Indian Visa Application Center - Demo Portal</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; background: linear-gradient(160deg, #132a24 0%, #1e293b 60%, #2b2118 100%); color: #0f172a; min-height: 100vh; }
    .topbar { background: #232c68; color: #fff; padding: 12px 28px; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.08); }
    .btn-pill { background: #fff; color: #ea580c; border: none; border-radius: 999px; padding: 6px 8px 6px 18px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; }
    .btn-pill-arrow { background: #ff751a; color: #fff; width: 24px; height: 24px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; }
    .btn-orange { background: #ff751a; color: #fff; border: none; border-radius: 999px; padding: 14px 26px; font-weight: 600; cursor: pointer; width: 100%; font-size: 15px; display: inline-flex; align-items: center; justify-content: center; gap: 10px; }
    .btn-orange:hover:not(:disabled) { background: #ea580c; }
    .btn-orange:disabled { opacity: 0.5; cursor: not-allowed; }
    .hero { text-align: center; color: #fff; padding: 90px 20px; }
    .card { max-width: 660px; margin: 36px auto; background: #fff; border-radius: 22px; padding: 32px; box-shadow: 0 24px 60px rgba(0,0,0,0.42); }
    .field { border: 1px solid #e2e8f0; border-radius: 14px; padding: 12px 16px; margin-bottom: 14px; }
    .field label { display: block; font-size: 12px; color: #64748b; margin-bottom: 4px; }
    .field input { border: none; outline: none; width: 100%; font-size: 15px; }
    .otp-row { display: flex; gap: 10px; justify-content: center; margin: 20px 0; }
    .otp-row input { width: 48px; height: 52px; text-align: center; font-size: 20px; border: 1px solid #cbd5e1; border-radius: 12px; }
    .cf-box { border: 1px solid #d1d5db; border-radius: 6px; padding: 12px 16px; margin: 16px 0; display: flex; justify-content: space-between; align-items: center; background: #fafafa; max-width: 310px; }
    .info-banner { background: #ecfdf5; border-left: 3px solid #064e3b; color: #064e3b; padding: 12px 16px; border-radius: 10px; margin: 16px 0; font-size: 13px; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.72); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; z-index: 50; }
    .modal-card { background: #fff; border-radius: 18px; padding: 44px 32px 28px; max-width: 760px; width: 92%; max-height: 86vh; overflow-y: auto; position: relative; box-shadow: 0 25px 60px rgba(0,0,0,0.42); }
    .modal-card h3 { margin: 0 0 14px; text-align: center; color: #0f3d33; font-size: 22px; }
    .modal-card ul { margin: 0; padding-left: 20px; color: #334155; line-height: 1.75; font-size: 15px; }
    .modal-close { position: absolute; top: 14px; right: 14px; border: none; background: #f1f5f9; border-radius: 999px; width: 34px; height: 34px; cursor: pointer; font-size: 18px; color: #475569; }
    .advisory-box { border: 1px solid #fdba74; border-radius: 14px; overflow: hidden; background: #fffaf5; }
    .advisory-head { background: #ff6b1a; color: #fff; padding: 18px 22px; }
    .advisory-badge { display: inline-block; background: #fff; color: #ff6b1a; font-size: 11px; font-weight: 700; padding: 2px 10px; border-radius: 999px; margin-bottom: 8px; }
    .advisory-title { margin: 0; font-size: 17px; font-weight: 700; line-height: 1.35; }
    .advisory-body { padding: 20px 24px; }
    .advisory-thanks { text-align: center; font-weight: 700; color: #0f172a; margin: 18px 0 14px; font-size: 14px; }
    .dropdown-btn { width: 100%; text-align: left; padding: 16px; border: 1px solid #cbd5e1; border-radius: 14px; background: #fff; cursor: pointer; margin-bottom: 12px; font-size: 15px; font-weight: 500; }
    .dropdown-list { border: 1px solid #cbd5e1; border-radius: 14px; margin-bottom: 16px; overflow: hidden; }
    .dropdown-item { padding: 14px 16px; cursor: pointer; background: #fff; border-bottom: 1px solid #f1f5f9; }
    .dropdown-item:hover { background: #fff7ed; }
    .cal-box { border: 1px solid #e2e8f0; border-radius: 16px; padding: 16px; margin-bottom: 14px; }
    .cal-weekdays { display: grid; grid-template-columns: repeat(7, 1fr); text-align: center; font-size: 12px; font-weight: 600; color: #64748b; padding-bottom: 10px; border-bottom: 1px solid #f1f5f9; margin-bottom: 10px; }
    .cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 8px; }
    .cal-day { padding: 10px 0; border: 1px solid transparent; border-radius: 10px; background: #fff; cursor: pointer; font-size: 14px; color: #0f172a; }
    .cal-day:hover:not(:disabled) { background: #fff7ed; border-color: #fdba74; }
    .cal-day:disabled { color: #cbd5e1; cursor: not-allowed; }
    .cal-day.selected { background: #ff751a; color: #fff; border-color: #ff751a; font-weight: 600; }
    .hidden { display: none !important; }
    .error-banner { background: #fee2e2; color: #991b1b; padding: 10px 14px; border-radius: 10px; margin-bottom: 12px; font-size: 13px; }
    .pay-methods { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 18px 0; }
    .pay-card { border: 1px solid #e2e8f0; border-radius: 14px; padding: 14px; text-align: center; font-weight: 600; background: #f8fafc; }
  </style>
</head>
<body>
  <div class="topbar">
    <strong>INDIAN VISA APPLICATION CENTER (DEMO)</strong>
    <button id="nav-signin" class="btn-pill" onclick="goSignIn()">Sign In <span class="btn-pill-arrow">→</span></button>
  </div>

  <!-- View 1: Landing -->
  <div id="view-landing" class="hero">
    <h1>Welcome to Indian Visa Application Center</h1>
    <p>Book your visa appointment using secure gateway and trusted platform</p>
  </div>

  <!-- View 2: Sign In -->
  <div id="view-signin" class="card hidden">
    <h2>Sign In</h2>
    <p>Your data is secure with us. By signing in, you can start to book your appointment.</p>
    <div class="field">
      <label>Your Contact Number</label>
      <input id="contact-input" name="contact" type="text" placeholder="01......" />
    </div>
    <div class="field">
      <label>Password</label>
      <input id="password-input" name="password" type="password" placeholder="Enter your password" />
    </div>
    <div class="cf-box" id="cf-login">
      <span id="cf-login-status">Verifying...</span>
      <span>CLOUDFLARE</span>
      <input type="hidden" name="cf-turnstile-response" id="cf-login-token" value="" />
    </div>
    <button id="btn-signin-now" class="btn-orange" disabled onclick="submitSignIn()">Sign In Now</button>
  </div>

  <!-- View 3: Verify OTP -->
  <div id="view-otp" class="card hidden">
    <h2>Verify OTP</h2>
    <p>Enter the 6-digit OTP sent to your mobile.</p>
    <div class="otp-row">
      <input maxlength="1" class="otp-box" oninput="onOtpInput()" />
      <input maxlength="1" class="otp-box" oninput="onOtpInput()" />
      <input maxlength="1" class="otp-box" oninput="onOtpInput()" />
      <span>-</span>
      <input maxlength="1" class="otp-box" oninput="onOtpInput()" />
      <input maxlength="1" class="otp-box" oninput="onOtpInput()" />
      <input maxlength="1" class="otp-box" oninput="onOtpInput()" />
    </div>
    <button id="btn-verify-otp" class="btn-orange" disabled onclick="submitOtp()">Verify OTP</button>
  </div>

  <!-- View 4: Post-login Home -->
  <div id="view-home" class="hero hidden">
    <h1>Welcome to Indian Visa Application Center</h1>
    <p>Book your visa appointment using secure gateway and trusted platform</p>
    <button id="btn-take-appointment" class="btn-orange" style="max-width:280px;margin:20px auto;" onclick="takeAppointment()">Take Your Appointment</button>
  </div>

  <!-- View 5: Next Step -->
  <div id="view-next-step" class="card hidden">
    <h2>To book your visa appointment</h2>
    <ul>
      <li>Upload your primary web file first to proceed with IVAC appointment booking.</li>
      <li>Slot booking period will start from 05:00 PM</li>
    </ul>
    <button id="btn-next-step" class="btn-orange" onclick="goConfirmContinue()">Next Step</button>
  </div>

  <!-- View 5b: Confirm and Continue -->
  <div id="view-confirm-continue" class="card hidden">
    <h2>Confirm Instructions</h2>
    <p>Please confirm you have read all appointment instructions before uploading your PDF.</p>
    <button id="btn-confirm-continue" class="btn-orange" onclick="goPdfUpload()">Confirm and Continue</button>
  </div>

  <!-- View 6: PDF Upload -->
  <div id="view-pdf" class="card hidden">
    <h2>Total number of applicants: 1</h2>
    <div class="field">
      <label>Primary Applicant</label>
      <div>YOUSUF MIA</div>
    </div>
    <input id="pdf-file" type="file" accept="application/pdf" onchange="onPdfSelected()" />
    <div id="uploading-indicator" class="hidden" style="margin:10px 0;color:#64748b;">Uploading...</div>
    <div id="upload-done" class="hidden" style="margin:10px 0;color:#16a34a;">Uploaded webfile.pdf</div>
    <div class="cf-box" id="cf-pdf">
      <span id="cf-pdf-status">Verifying...</span>
      <span>CLOUDFLARE</span>
      <input type="hidden" name="cf-turnstile-response" id="cf-pdf-token" value="" />
    </div>
    <button id="btn-confirm-info" class="btn-orange" disabled onclick="confirmAllInfo()">Confirm All Information is Correct</button>
    <button id="btn-save-continue" class="btn-orange hidden" style="margin-top:10px;" onclick="saveAndContinue()">Save and Continue</button>
  </div>

  <!-- View 7: Select Mission & IVAC Center -->
  <div id="view-center" class="card hidden">
    <div class="field">
      <label>Select a mission</label>
      <div>Chittagong</div>
    </div>
    <button id="center-dropdown-btn" class="dropdown-btn" onclick="toggleCenterList()">Select IVAC center</button>
    <div id="center-dropdown-list" class="dropdown-list hidden">
      <div class="dropdown-item" role="option" onclick="pickCenter('IVAC, CHITTAGONG')">IVAC, CHITTAGONG</div>
    </div>
    <button id="btn-confirm-center" class="btn-orange" onclick="confirmCenter()">Confirm Mission &amp; IVAC Center</button>
  </div>

  <!-- View 8: Select Date & Continue Booking -->
  <div id="view-date" class="card hidden">
    <h2>Select Appointment Date</h2>
    <div id="slot-error" class="error-banner hidden">No slot available for selected date. Please try another date.</div>
    <div class="cal-box">
      <div class="cal-weekdays">
        <span>S</span><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span>
      </div>
      <div class="cal-grid" id="cal-grid">
        <span></span><span></span>
        <button class="cal-day" disabled>1</button>
        <button class="cal-day" disabled>2</button>
        <button class="cal-day" disabled>3</button>
        <button class="cal-day" disabled>4</button>
        <button class="cal-day" disabled>5</button>
        <button class="cal-day" disabled>6</button>
        <button class="cal-day" disabled>7</button>
        <button class="cal-day" disabled>8</button>
        <button class="cal-day" disabled>9</button>
        <button class="cal-day" disabled>10</button>
        <button class="cal-day" disabled>11</button>
        <button class="cal-day" disabled>12</button>
        <button class="cal-day" disabled>13</button>
        <button class="cal-day" disabled>14</button>
        <button class="cal-day" data-date="15" onclick="pickDate('15', this)">15</button>
        <button class="cal-day" data-date="16" onclick="pickDate('16', this)">16</button>
        <button class="cal-day" data-date="17" onclick="pickDate('17', this)">17</button>
        <button class="cal-day" data-date="18" onclick="pickDate('18', this)">18</button>
        <button class="cal-day" data-date="19" onclick="pickDate('19', this)">19</button>
        <button class="cal-day" data-date="20" onclick="pickDate('20', this)">20</button>
      </div>
    </div>
    <div class="info-banner">Your payment invoice will be sent to your registered email address shortly.</div>
    <div class="cf-box" id="cf-date">
      <span id="cf-date-status">Verifying...</span>
      <span>CLOUDFLARE</span>
      <input type="hidden" name="cf-turnstile-response" id="cf-date-token" value="" />
    </div>
    <button id="btn-continue-booking" class="btn-orange" disabled onclick="continueBooking()">Continue Booking</button>
  </div>

  <!-- View 9: Payment -->
  <div id="view-payment" class="card hidden">
    <h2>Payment &amp; Final Confirmation</h2>
    <p id="payment-summary">Slot reserved! Complete payment (BDT 800) to finish booking.</p>
    <div class="pay-methods">
      <div class="pay-card">bKash</div>
      <div class="pay-card">Nagad</div>
    </div>
    <button type="button" class="btn-orange" onclick="alert('Demo payment gateway reached!')">Pay Now (BDT 800)</button>
  </div>

  <!-- Popups: Advisory (underneath) & Important Notice (on top) -->
  <div id="modal-advisory" class="modal-backdrop">
    <div class="modal-card">
      <button class="modal-close" aria-label="Close" onclick="closePopup('advisory')">×</button>
      <div class="advisory-box">
        <div class="advisory-head">
          <span class="advisory-badge">NEW</span>
          <p class="advisory-title">ADVISORY - REVISION OF VISA CATEGORY-WISE LIST OF REQUIRED DOCUMENTS</p>
        </div>
        <div class="advisory-body">
          <ul>
            <li>This is for the information of all concerned that the list of documents required for submission of Indian visa applications has been revised.</li>
            <li>All applicants are advised to carefully review the revised document checklist applicable to their respective visa category before visiting the Indian Visa Application Centre (IVAC).</li>
            <li>Applicants are required to submit all documents prescribed under the revised checklist to avoid any inconvenience or delay.</li>
          </ul>
          <p class="advisory-thanks">We thank you for your attention and cooperation</p>
          <button type="button" class="btn-orange">Download Visa Category-Wise Required Documents</button>
        </div>
      </div>
    </div>
  </div>
  <div id="modal-notice" class="modal-backdrop">
    <div class="modal-card">
      <button class="modal-close" aria-label="Close" onclick="closePopup('notice')">×</button>
      <h3>Important Notice</h3>
      <ul>
        <li>Appointment booking shall remain open from 12:00 Noon to 05:00 PM.</li>
        <li>Uploaded webfiles must be original visa application PDFs.</li>
      </ul>
    </div>
  </div>

  <script>
    let phase = 'pre';
    let selectedCenter = '';
    let selectedDate = '';
    let pdfUploaded = false;

    function report(event, data = {}) {
      fetch('/__mock/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event, ...data })
      }).catch(() => {});
    }

    function showOnly(id) {
      document.querySelectorAll('[id^="view-"]').forEach(el => el.classList.add('hidden'));
      document.getElementById(id).classList.remove('hidden');
    }

    function closePopup(kind) {
      if (kind === 'notice') document.getElementById('modal-notice').classList.add('hidden');
      if (kind === 'advisory') document.getElementById('modal-advisory').classList.add('hidden');
      report('popup_closed', { phase, kind });
    }

    function openPopups(newPhase) {
      phase = newPhase;
      document.getElementById('modal-advisory').classList.remove('hidden');
      document.getElementById('modal-notice').classList.remove('hidden');
    }

    function simulateTurnstile(prefix, onDone) {
      const statusEl = document.getElementById(prefix + '-status');
      const tokenEl = document.getElementById(prefix + '-token');
      statusEl.textContent = 'Verifying...';
      tokenEl.value = '';
      setTimeout(() => {
        statusEl.textContent = 'Success!';
        tokenEl.value = 'demo-turnstile-token-' + Date.now();
        if (onDone) onDone();
      }, 450);
    }

    function goSignIn() {
      showOnly('view-signin');
      simulateTurnstile('cf-login', () => {
        document.getElementById('btn-signin-now').disabled = false;
      });
    }

    function submitSignIn() {
      const phone = document.getElementById('contact-input').value;
      report('signin', { phone });
      showOnly('view-otp');
    }

    function onOtpInput() {
      const boxes = Array.from(document.querySelectorAll('.otp-box'));
      const code = boxes.map(b => b.value.trim()).join('');
      document.getElementById('btn-verify-otp').disabled = code.length < 6;
    }

    function submitOtp() {
      const code = Array.from(document.querySelectorAll('.otp-box')).map(b => b.value.trim()).join('');
      report('otp', { code });
      showOnly('view-home');
      openPopups('post');
    }

    function takeAppointment() {
      report('take_appointment');
      showOnly('view-next-step');
    }

    function goConfirmContinue() {
      report('next_step');
      showOnly('view-confirm-continue');
    }

    function goPdfUpload() {
      report('confirm_continue');
      showOnly('view-pdf');
      simulateTurnstile('cf-pdf', updatePdfButton);
    }

    function onPdfSelected() {
      const input = document.getElementById('pdf-file');
      const files = Array.from(input.files || []).map(f => f.name);
      document.getElementById('uploading-indicator').classList.remove('hidden');
      setTimeout(() => {
        document.getElementById('uploading-indicator').classList.add('hidden');
        document.getElementById('upload-done').classList.remove('hidden');
        pdfUploaded = true;
        report('pdf_uploaded', { files });
        updatePdfButton();
      }, 350);
    }

    function updatePdfButton() {
      const token = document.getElementById('cf-pdf-token').value;
      document.getElementById('btn-confirm-info').disabled = !(pdfUploaded && token);
    }

    function confirmAllInfo() {
      report('confirm_info');
      document.getElementById('btn-confirm-info').classList.add('hidden');
      document.getElementById('btn-save-continue').classList.remove('hidden');
    }

    function saveAndContinue() {
      report('save_continue');
      showOnly('view-center');
    }

    function toggleCenterList() {
      document.getElementById('center-dropdown-list').classList.toggle('hidden');
    }

    function pickCenter(name) {
      selectedCenter = name;
      document.getElementById('center-dropdown-btn').textContent = name;
      document.getElementById('center-dropdown-list').classList.add('hidden');
      report('center_selected', { center: name });
    }

    function confirmCenter() {
      report('confirm_center', { center: selectedCenter });
      showOnly('view-date');
      simulateTurnstile('cf-date', updateBookingButton);
    }

    function pickDate(day, btn) {
      selectedDate = day;
      document.querySelectorAll('.cal-day').forEach(b => b.classList.remove('selected'));
      btn.classList.add('selected');
      document.getElementById('slot-error').classList.add('hidden');
      updateBookingButton();
    }

    function updateBookingButton() {
      const token = document.getElementById('cf-date-token').value;
      document.getElementById('btn-continue-booking').disabled = !(selectedDate && token);
    }

    function continueBooking() {
      report('try_date', { date: selectedDate });
      if (selectedDate === '15') {
        document.getElementById('slot-error').classList.remove('hidden');
        return;
      }
      report('payment_reached', { date: selectedDate });
      showOnly('view-payment');
    }
  </script>
</body>
</html>`;

export async function startMockPortal(port = 0): Promise<{
  url: string;
  state: MockPortalState;
  close: () => Promise<void>;
}> {
  const state: MockPortalState = {
    popupsClosedPreLogin: 0,
    signedInPhone: null,
    otpSubmitted: null,
    popupsClosedPostLogin: 0,
    tookAppointment: false,
    clickedNextStep: false,
    clickedConfirmAndContinue: false,
    uploadedFiles: [],
    clickedConfirmInfo: false,
    clickedSaveAndContinue: false,
    selectedCenter: null,
    clickedConfirmCenter: false,
    triedDates: [],
    reachedPayment: false,
  };

  const server = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/__mock/event") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        try {
          const data = JSON.parse(body || "{}") as Record<string, unknown>;
          switch (data.event) {
            case "popup_closed":
              if (data.phase === "pre") state.popupsClosedPreLogin += 1;
              else state.popupsClosedPostLogin += 1;
              break;
            case "signin":
              state.signedInPhone = String(data.phone ?? "");
              break;
            case "otp":
              state.otpSubmitted = String(data.code ?? "");
              break;
            case "take_appointment":
              state.tookAppointment = true;
              break;
            case "next_step":
              state.clickedNextStep = true;
              break;
            case "confirm_continue":
              state.clickedConfirmAndContinue = true;
              break;
            case "pdf_uploaded":
              state.uploadedFiles = Array.isArray(data.files) ? data.files.map(String) : [];
              break;
            case "confirm_info":
              state.clickedConfirmInfo = true;
              break;
            case "save_continue":
              state.clickedSaveAndContinue = true;
              break;
            case "center_selected":
              state.selectedCenter = String(data.center ?? "");
              break;
            case "confirm_center":
              state.clickedConfirmCenter = true;
              break;
            case "try_date":
              state.triedDates.push(String(data.date ?? ""));
              break;
            case "payment_reached":
              state.reachedPayment = true;
              break;
          }
        } catch {
          // ignore malformed event
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end('{"ok":true}');
      });
      return;
    }

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(DEMO_HTML);
  });

  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", () => resolve()));
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;

  return {
    url: `http://127.0.0.1:${actualPort}`,
    state,
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const port = Number(process.env.MOCK_PORTAL_PORT ?? 4199);
  const portal = await startMockPortal(port);
  console.log(`Mock IVAC Demo Portal running at ${portal.url}`);
}
