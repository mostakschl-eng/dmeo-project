import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { app, BrowserWindow, dialog } from "electron";

let apiProcess: ChildProcess | null = null;
let mainWindow: BrowserWindow | null = null;

function waitForServer(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      child.off("message", onMessage);
      child.off("error", onError);
      child.off("exit", onExit);
    };
    const onMessage = (message: unknown) => {
      if (typeof message !== "string" || !/^http:\/\/127\.0\.0\.1:\d+$/.test(message)) return;
      cleanup();
      resolve(message);
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onExit = (code: number | null) => onError(new Error(`Local API server exited (${code})`));
    const timeout = setTimeout(() => onError(new Error("Timed out waiting for local API server")), 15_000);
    child.on("message", onMessage);
    child.once("error", onError);
    child.once("exit", onExit);
  });
}

function startApiServer(): ChildProcess {
  const appRoot = app.getAppPath();
  const serverPath = path.join(appRoot, "bundle", "api", "server.cjs");
  const webDistPath = path.join(appRoot, "bundle", "web");
  const bundleEnvPath = path.join(appRoot, "bundle", ".env");
  const nodeModulesPath = path.join(appRoot, "node_modules");

  const child = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      PORT: "0",
      HOST: "127.0.0.1",
      IVAC_DATA_DIR: process.env.IVAC_DATA_DIR?.trim() || app.getPath("userData"),
      IVAC_WEB_DIST: webDistPath,
      IVAC_BUNDLE_ENV: bundleEnvPath,
      NODE_PATH: nodeModulesPath,
    },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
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
  const baseUrl = await waitForServer(apiProcess);

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    show: !isSmokeTest,
    icon: path.join(app.getAppPath(), "bundle", "icon.ico"),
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

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });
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
}

app.on("before-quit", () => {
  stopApiServer();
});

app.on("window-all-closed", () => {
  stopApiServer();
  if (process.platform !== "darwin") {
    app.quit();
  }
});
