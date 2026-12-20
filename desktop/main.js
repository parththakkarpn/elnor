const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require("electron");
const { spawn, execSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");

let engineProcess = null;
let mainWindow = null;
let splashWindow = null;
let isQuitting = false;
let sessionHooksBound = false;
let activeRuntimeConfig = { apiBase: "http://127.0.0.1:8000/api", apiToken: "" };
let activeDataRoot = "";

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function getEngineCommand(port) {
  const exeName = process.platform === "win32" ? "elnor-engine.exe" : "elnor-engine";
  const packagedBin = path.join(process.resourcesPath, "elnor-engine", exeName);
  const localDistBin = path.join(__dirname, "..", "backend", "dist", "elnor-engine", exeName);

  if (app.isPackaged && fs.existsSync(packagedBin)) {
    return { cmd: packagedBin, args: ["--host", "127.0.0.1", "--port", String(port)] };
  }
  if (!app.isPackaged && fs.existsSync(localDistBin)) {
    return { cmd: localDistBin, args: ["--host", "127.0.0.1", "--port", String(port)] };
  }

  const pyBin =
    process.platform === "win32"
      ? path.join(__dirname, "..", "backend", ".venv", "Scripts", "python.exe")
      : path.join(__dirname, "..", "backend", ".venv", "bin", "python");
  const entryPy = path.join(__dirname, "..", "backend", "engine_entry.py");
  return { cmd: pyBin, args: [entryPy, "--host", "127.0.0.1", "--port", String(port)] };
}

function getFrontendHtmlPath() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "frontend", "dist", "index.html");
  }
  return path.join(__dirname, "..", "frontend", "dist", "index.html");
}

function waitForHealth(port, timeoutMs = 60000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const poll = () => {
      if (isQuitting) return reject(new Error("Application shutting down."));
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) {
          resolve();
        } else if (Date.now() - started > timeoutMs) {
          reject(new Error(`Engine health check failed with status ${res.statusCode}`));
        } else {
          setTimeout(poll, 200);
        }
      });
      req.on("error", () => {
        if (Date.now() - started > timeoutMs) {
          reject(new Error("Timed out waiting for local Elnor engine."));
        } else {
          setTimeout(poll, 200);
        }
      });
    };
    poll();
  });
}

function stopEngine() {
  if (!engineProcess) return;
  const proc = engineProcess;
  engineProcess = null;
  try {
    if (process.platform === "win32") {
      execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: "ignore" });
    } else {
      proc.kill("SIGTERM");
      setTimeout(() => {
        try {
          if (!proc.killed) proc.kill("SIGKILL");
        } catch {
          // Ignore already exited
        }
      }, 1500);
    }
  } catch {
    // Ignore cleanup errors
  }
}

function isAllowedHostFile(rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim()) return null;
  try {
    const resolved = fs.realpathSync(path.resolve(rawPath));
    const allowedRoots = [app.getPath("downloads"), activeDataRoot]
      .filter(Boolean)
      .map((r) => fs.realpathSync(path.resolve(r)));
    const ok = allowedRoots.some(
      (root) => resolved === root || resolved.startsWith(root + path.sep)
    );
    return ok ? resolved : null;
  } catch {
    return null;
  }
}

function setupAppMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ]
      : []),
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        ...(isMac
          ? [{ type: "separator" }, { role: "front" }, { type: "separator" }, { role: "window" }]
          : [{ role: "close" }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function getUniqueDownloadPath(downloadsDir, rawFilename) {
  const safeName = path.basename(rawFilename || "elnor_export.bin");
  const parsed = path.parse(safeName);
  let candidate = path.join(downloadsDir, safeName);
  let idx = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(downloadsDir, `${parsed.name} (${idx})${parsed.ext}`);
    idx += 1;
  }
  return candidate;
}

function createSplash() {
  splashWindow = new BrowserWindow({
    width: 360,
    height: 230,
    frame: false,
    resizable: false,
    center: true,
    backgroundColor: "#09090b",
    alwaysOnTop: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  splashWindow.loadFile(path.join(__dirname, "splash.html"));
}

async function bootApp() {
  setupAppMenu();
  createSplash();

  const port = await findFreePort();
  const sessionToken = crypto.randomBytes(32).toString("hex");
  const userDataDir = app.getPath("userData");
  const elnorDataDir = path.join(userDataDir, "elnor-data");
  fs.mkdirSync(elnorDataDir, { recursive: true });
  activeDataRoot = elnorDataDir;

  const logStream = fs.createWriteStream(path.join(userDataDir, "elnor-engine.log"), {
    flags: "a",
  });

  const { cmd, args } = getEngineCommand(port);
  engineProcess = spawn(cmd, args, {
    env: {
      ...process.env,
      ELNOR_DATA_DIR: elnorDataDir,
      ELNOR_API_TOKEN: sessionToken,
      PYTHONUNBUFFERED: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  engineProcess.stdout?.pipe(logStream);
  engineProcess.stderr?.pipe(logStream);
  engineProcess.on("exit", (code) => {
    if (!isQuitting && code !== 0) {
      logStream.write(`\n[elnor-engine exited unexpectedly with code ${code}]\n`);
    }
  });

  await waitForHealth(port, 60000);

  const apiBase = `http://127.0.0.1:${port}/api`;
  activeRuntimeConfig = { apiBase, apiToken: sessionToken };

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    show: false,
    title: "Elnor",
    backgroundColor: "#ffffff",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    trafficLightPosition: process.platform === "darwin" ? { x: 16, y: 18 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (!sessionHooksBound) {
    sessionHooksBound = true;
    const cspPolicy = [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' http://127.0.0.1:${port} data: blob:`,
      `media-src 'self' http://127.0.0.1:${port} blob:`,
      `connect-src 'self' http://127.0.0.1:${port}`,
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
    ].join("; ");

    mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
      const headers = { ...(details.responseHeaders || {}) };
      if (details.url.startsWith("file://")) {
        headers["Content-Security-Policy"] = [cspPolicy];
      }
      callback({ responseHeaders: headers });
    });

    mainWindow.webContents.session.on("will-download", (_event, item) => {
      const downloadsDir = app.getPath("downloads");
      const destPath = getUniqueDownloadPath(downloadsDir, item.getFilename());
      item.setSavePath(destPath);
      item.once("done", (_doneEvent, state) => {
        if (state === "completed" && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("elnor:download-complete", {
            filename: path.basename(destPath),
            savePath: destPath,
            state,
          });
        }
      });
    });
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`http://127.0.0.1:${port}/`) || url.startsWith("blob:")) {
      return { action: "allow" };
    }
    return { action: "deny" };
  });

  mainWindow.once("ready-to-show", () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
      splashWindow = null;
    }
    mainWindow?.show();
  });

  await mainWindow.loadFile(getFrontendHtmlPath());
}

ipcMain.on("elnor:get-config", (event) => {
  event.returnValue = activeRuntimeConfig;
});

ipcMain.handle("elnor:show-in-folder", (_event, fullPath) => {
  const safePath = isAllowedHostFile(fullPath);
  if (safePath && fs.existsSync(safePath)) {
    shell.showItemInFolder(safePath);
    return true;
  }
  return false;
});

ipcMain.handle("elnor:open-file", async (_event, fullPath) => {
  const safePath = isAllowedHostFile(fullPath);
  if (safePath && fs.existsSync(safePath)) {
    await shell.openPath(safePath);
    return true;
  }
  return false;
});

app.whenReady().then(() => {
  bootApp().catch((err) => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
      splashWindow = null;
    }
    dialog.showErrorBox(
      "Elnor Startup Error",
      `Unable to start the local Elnor forensics engine:\n\n${err.message}`
    );
    stopEngine();
    app.quit();
  });
});

app.on("before-quit", () => {
  isQuitting = true;
  stopEngine();
});

app.on("window-all-closed", () => {
  isQuitting = true;
  stopEngine();
  app.quit();
});
