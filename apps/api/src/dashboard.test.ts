import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";

test("local dashboard protects its API and saves only accepted PDF uploads", { timeout: 20_000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ivac-dashboard-test-"));
  const server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "0",
      DEVICE_TOKEN: "",
      IVAC_DATA_DIR: dataDir,
      IVAC_USE_MEMORY_DB: "true",
      SUPABASE_URL: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(server, "exit");
  const lines = createInterface({ input: server.stdout });

  try {
    let url = "";
    for await (const line of lines) {
      url = line.match(/Server listening at (http:\/\/127\.0\.0\.1:\d+)/)?.[1] ?? "";
      if (url) break;
    }
    assert.ok(url, "dashboard API failed to start");

    for (const headers of [
      { Origin: "https://external.invalid" },
      { "Sec-Fetch-Site": "cross-site" },
    ] as HeadersInit[]) {
      assert.equal((await fetch(`${url}/api/clients`, { headers })).status, 403);
    }
    assert.equal((await fetch(`${url}/device/health`)).status, 401);
    const list = await fetch(`${url}/api/clients`, { headers: { Origin: url } });
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).clients, []);

    const pdf = new Blob(["%PDF-1.4\n%%EOF\n"], { type: "application/pdf" });
    const fields = () => {
      const form = new FormData();
      form.set("phone", "01900000000");
      form.set("fullName", "Synthetic Test Applicant");
      form.set("ivacPassword", "test-password");
      form.append("pdf", pdf, "résumé.pdf");
      return form;
    };
    const bad = fields();
    bad.append("pdf", new Blob(["text"], { type: "application/pdf" }), "spoofed.pdf");
    assert.equal((await fetch(`${url}/api/clients`, { method: "POST", body: bad })).status, 400);
    assert.deepEqual(fs.readdirSync(path.join(dataDir, "pdf-cache")), []);

    const create = await fetch(`${url}/api/clients`, { method: "POST", body: fields() });
    assert.equal(create.status, 201);
    const { client } = await create.json();
    const pdfUrl = `${url}/api/clients/${client.id}/pdfs/${client.pdfs[0].id}`;
    const read = await fetch(pdfUrl);
    assert.equal(read.status, 200);
    assert.match(read.headers.get("content-disposition") ?? "", /r%C3%A9sum%C3%A9\.pdf/);
    assert.equal(await read.text(), await pdf.text());
    assert.equal((await fetch(pdfUrl, { method: "DELETE" })).status, 200);
    assert.equal((await fetch(`${url}/api/clients/${client.id}/pdf`)).status, 404);
    assert.deepEqual(fs.readdirSync(path.join(dataDir, "pdf-cache")), []);
  } finally {
    lines.close();
    server.kill();
    await exited;
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
