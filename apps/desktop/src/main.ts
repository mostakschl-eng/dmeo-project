import { spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { app, BrowserWindow, dialog } from "electron";

const API_PORT = Number(process.env.PORT ?? 4173);
let apiProcess: ChildProcess | null = null;
let mainWindow: BrowserWindow | null = null;

function waitForServer(url: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else if (Date.now() < deadline) {
          setTimeout(check, 200);
        } else {
          reject(new Error(`Server returned status ${res.statusCode}`));
        }
      });
      req.on("error", () => {
        if (Date.now() < deadline) {
          setTimeout(check, 200);
        } else {
          reject(new Error("Timed out waiting for local API server"));
        }
      });
    };
    check();
  });
}

function startApiServer(): ChildProcess {
  const appRoot = app.getAppPath();
  const serverPath = path.join(appRoot, "bundle", "api", "server.cjs");
  const webDistPath = path.join(appRoot, "bundle", "web");
  const nodeModulesPath = path.join(appRoot, "node_modules");

  const child = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      PORT: String(API_PORT),
      HOST: "127.0.0.1",
      IVAC_DATA_DIR: app.getPath("userData"),
      IVAC_WEB_DIST: webDistPath,
      NODE_PATH: nodeModulesPath,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  child.stdout?.on("data", (d) => process.stdout.write(`[api] ${d}`));
  child.stderr?.on("data", (d) => process.stderr.write(`[api] ${d}`));
  return child;
}

function stopApiServer() {
  if (apiProcess && !apiProcess.killed) {
    apiProcess.kill();
    apiProcess = null;
  }
}

async function createWindow() {
  const isSmokeTest = process.env.IVAC_SMOKE_TEST === "1";

  apiProcess = startApiServer();
  const baseUrl = `http://127.0.0.1:${API_PORT}`;
  await waitForServer(`${baseUrl}/api/summary`);

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    show: !isSmokeTest,
    title: "IVAC OTP & Appointment Automation",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  await mainWindow.loadURL(baseUrl);

  if (isSmokeTest) {
    const title = await mainWindow.webContents.getTitle();
    console.log(`SMOKE_TEST_OK title="${title}" url="${baseUrl}"`);
    stopApiServer();
    app.exit(0);
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  createWindow().catch((err) => {
    dialog.showErrorBox(
      "Failed to start IVAC Automation",
      err instanceof Error ? err.message : String(err),
    );
    stopApiServer();
    app.exit(1);
  });
});

app.on("before-quit", () => {
  stopApiServer();
});

app.on("window-all-closed", () => {
  stopApiServer();
  if (process.platform !== "darwin") {
    app.quit();
  }
});
