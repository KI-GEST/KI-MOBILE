import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } from "electron";
import * as fs from "fs";
import * as path from "path";
import { buildPairingUri, createOffer, lanIPv4, lanIPv4Candidates, PAIRING_PORT } from "./pairing";
import { loadOrCreateIdentity } from "./tls";
import {
  CaptureResult, CalendarEventInfo, ContactInfo, DeviceStatus, FileOffer, FileProgress, FileResult, MAX_FILE_SIZE,
  PairingServer, PhoneAppSource, PhoneNotification, PhotoInfo, ReceivedFile, SmsInfo, SmsResult,
} from "./pairing-server";
import { adbConnect, adbForward, adbOpenWirelessDebugging, adbPair, adbReverse, adbScreencap, getAdbStatus } from "./adb";
import { executePcCommand } from "./pc-control";
import { PcAdvertiser } from "./discovery";

const isDev = !app.isPackaged;
let pairingServer: PairingServer | null = null;
let certFingerprint = "";
const advertiser = new PcAdvertiser();
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

export interface PairingStateView {
  paired: boolean;
  deviceName: string | null;
  brand: string | null;
  model: string | null;
  androidVersion: number | null;
  androidRelease: string | null;
  ip_address: string | null;
  pairedAt: number | null;
}

export interface DeviceStateView {
  connected: boolean;
  status: DeviceStatus | null;
  updatedAt: number | null;
  latencyMs: number | null;
}

export interface NotificationAppView {
  package: string;
  app: string;
  allowed: boolean;
}

const NOT_PAIRED: PairingStateView = { paired: false, deviceName: null, brand: null, model: null, androidVersion: null, androidRelease: null, ip_address: null, pairedAt: null };
const NO_DEVICE: DeviceStateView = { connected: false, status: null, updatedAt: null, latencyMs: null };
const MAX_NOTIFICATIONS = 100;
const MAX_SMS = 500;
const MAX_FILES = 100;

export interface FileHistoryView {
  id: number;
  name: string;
  size: number;
  direction: "in" | "out";
  path: string | null;
  timestamp_ms: number;
  error?: string;
}

let pairingState: PairingStateView = NOT_PAIRED;
let deviceState: DeviceStateView = NO_DEVICE;
let notifications: PhoneNotification[] = [];
/** SMS conservés en mémoire, désactivés par défaut (données sensibles). */
let smsEnabled = false;
let smsMessages: SmsInfo[] = [];
let fileOffers: FileOffer[] = [];
let fileHistory: FileHistoryView[] = [];
const fileProgress = new Map<number, FileProgress>();
let contacts: ContactInfo[] = [];
let calendar: CalendarEventInfo[] = [];
let photos: PhotoInfo[] = [];
let capture: CaptureResult | null = null;
/** Applications autorisées : refusé par défaut, donc aucune notification n'est transférée sans choix explicite. */
let allowedPackages: string[] = [];
/** Applications signalées par le téléphone, avec leur nom lisible. */
const seenApps = new Map<string, string>();

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload);
  }
}

function setPairingState(next: PairingStateView): void {
  pairingState = next;
  broadcast("pairing:state", pairingState);
}

function setDeviceState(next: DeviceStateView): void {
  deviceState = next;
  broadcast("device:state", deviceState);
}

function appsView(): NotificationAppView[] {
  return [...seenApps.entries()]
    .map(([pkg, label]) => ({ package: pkg, app: label, allowed: allowedPackages.includes(pkg) }))
    .sort((a, b) => a.app.localeCompare(b.app, "fr"));
}

function filesDir(): string {
  return path.join(app.getPath("downloads"), "KI-MOBILE");
}

function filesView(): {
  offers: FileOffer[];
  history: FileHistoryView[];
  progress: FileProgress[];
} {
  return { offers: fileOffers, history: fileHistory, progress: [...fileProgress.values()] };
}

function broadcastFiles(): void {
  broadcast("file:state", filesView());
}

function clearPendingFiles(): void {
  fileOffers = [];
  fileProgress.clear();
  broadcastFiles();
}

/** Écrit un fichier reçu du téléphone dans Téléchargements/KI-MOBILE, sans écraser les précédents. */
async function writeReceivedFile(file: ReceivedFile): Promise<void> {
  const dir = filesDir();
  try {
    fs.mkdirSync(dir, { recursive: true });
    const parsed = path.parse(file.name);
    let target = path.join(dir, file.name);
    for (let suffix = 1; fs.existsSync(target); suffix++) {
      target = path.join(dir, `${parsed.name}-${suffix}${parsed.ext}`);
    }
    await fs.promises.writeFile(target, file.data);
    fileHistory = [
      { id: file.id, name: path.basename(target), size: file.size, direction: "in" as const, path: target, timestamp_ms: Date.now() },
      ...fileHistory,
    ].slice(0, MAX_FILES);
    pairingServer?.completeReceive(file.id, true);
  } catch (err) {
    const error = err instanceof Error ? err.message : "écriture impossible";
    pairingServer?.completeReceive(file.id, false, error);
    fileHistory = [
      { id: file.id, name: file.name, size: file.size, direction: "in" as const, path: null, timestamp_ms: Date.now(), error },
      ...fileHistory,
    ].slice(0, MAX_FILES);
  }
  fileProgress.delete(file.id);
  broadcastFiles();
}

function broadcastApps(): void {
  broadcast("notifications:apps", appsView());
}

function settingsPath(): string {
  return path.join(app.getPath("userData"), "settings.json");
}

function loadSettings(): void {
  try {
    const data = JSON.parse(fs.readFileSync(settingsPath(), "utf8")) as {
      allowedPackages?: unknown;
      knownApps?: unknown;
      smsEnabled?: unknown;
    };
    if (Array.isArray(data.allowedPackages)) {
      allowedPackages = data.allowedPackages.filter(
        (p): p is string => typeof p === "string" && p.length > 0 && p.length <= 200,
      );
    }
    if (data.knownApps && typeof data.knownApps === "object") {
      for (const [pkg, label] of Object.entries(data.knownApps)) {
        if (typeof label === "string" && pkg.length > 0 && pkg.length <= 200) {
          seenApps.set(pkg, label.slice(0, 80));
        }
      }
    }
    smsEnabled = data.smsEnabled === true;
  } catch {
    // Premier lancement ou fichier illisible : aucun partage de données sensibles par défaut.
  }
}

function saveSettings(): void {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(
      settingsPath(),
      JSON.stringify({ allowedPackages, knownApps: Object.fromEntries(seenApps), smsEnabled }, null, 2),
    );
  } catch (err) {
    console.error("Impossible d'enregistrer les réglages :", err);
  }
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 720,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: "#0f172a",
    title: "KI-MOBILE",
    icon: path.join(__dirname, "..", "assets", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow = win;

  win.on("close", (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });

  if (isDev) {
    win.loadURL("http://localhost:5173");
  } else {
    win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
}

function createTray(): void {
  if (tray) return;
  const iconPath = path.join(__dirname, "..", "assets", "icon.png");
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip("KI-MOBILE");
  const menu = Menu.buildFromTemplate([
    { label: "Ouvrir KI-MOBILE", click: () => { mainWindow?.show(); mainWindow?.focus(); } },
    { type: "separator" },
    { label: "Quitter", click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
  tray.on("double-click", () => { mainWindow?.show(); mainWindow?.focus(); });
}

ipcMain.handle("pairing:status", () => pairingState);
ipcMain.handle("device:state", () => deviceState);
ipcMain.handle("notifications:list", () => notifications);
ipcMain.handle("notifications:apps", () => appsView());

ipcMain.handle("notifications:setAllowed", (_event, packages: unknown) => {
  if (!Array.isArray(packages)) throw new Error("Liste d'applications invalide");
  allowedPackages = packages.filter((p): p is string => typeof p === "string" && p.length > 0 && p.length <= 200);
  saveSettings();
  pairingServer?.setAllowedPackages(allowedPackages);
  broadcastApps();
  return appsView();
});

ipcMain.handle("sms:status", () => ({ enabled: smsEnabled, messages: smsMessages }));

ipcMain.handle("sms:setEnabled", (_event, enabled: unknown) => {
  if (typeof enabled !== "boolean") throw new Error("Valeur invalide");
  smsEnabled = enabled;
  if (!enabled) smsMessages = [];
  saveSettings();
  pairingServer?.setSmsEnabled(enabled);
  broadcast("sms:enabled", enabled);
  broadcast("sms:update", smsMessages);
  return enabled;
});

ipcMain.handle("sms:send", (_event, address: unknown, body: unknown) => {
  if (!smsEnabled) throw new Error("Accès aux SMS désactivé sur le PC");
  if (typeof address !== "string" || typeof body !== "string") throw new Error("Destinataire ou message invalide");
  const id = Date.now() + Math.floor(Math.random() * 1000);
  if (!pairingServer?.sendSms(id, address.trim(), body)) {
    throw new Error("Aucun téléphone connecté pour envoyer ce SMS");
  }
  return id;
});

ipcMain.handle("files:status", () => filesView());

ipcMain.handle("files:pick", async () => {
  const result = await dialog.showOpenDialog({
    title: "Choisir un fichier à envoyer au téléphone",
    properties: ["openFile"],
  });
  return result.canceled ? null : (result.filePaths[0] ?? null);
});

ipcMain.handle("files:send", async (_event, filePath: unknown) => {
  if (typeof filePath !== "string") throw new Error("Fichier invalide");
  const stat = await fs.promises.stat(filePath);
  if (stat.size === 0 || stat.size > MAX_FILE_SIZE) throw new Error("Fichier vide ou trop volumineux (limite : 25 Mio)");
  const data = await fs.promises.readFile(filePath);
  const offer = pairingServer?.sendFile(path.basename(filePath), data);
  if (!offer) throw new Error("Aucun téléphone connecté pour envoyer ce fichier");
  fileHistory = [
    { id: offer.id, name: offer.name, size: offer.size, direction: "out" as const, path: null, timestamp_ms: Date.now() },
    ...fileHistory,
  ].slice(0, MAX_FILES);
  broadcastFiles();
  return offer;
});

ipcMain.handle("files:respond", (_event, id: unknown, accepted: unknown) => {
  if (typeof id !== "number" || typeof accepted !== "boolean") throw new Error("Réponse invalide");
  const ok = pairingServer?.respondToFile(id, accepted) ?? false;
  if (ok && !accepted) fileOffers = fileOffers.filter((o) => o.id !== id);
  broadcastFiles();
  return ok;
});

ipcMain.handle("files:cancel", (_event, id: unknown) => {
  if (typeof id !== "number") throw new Error("Identifiant invalide");
  pairingServer?.cancelFile(id, "annulé depuis le PC");
  fileOffers = fileOffers.filter((o) => o.id !== id);
  fileProgress.delete(id);
  broadcastFiles();
});

ipcMain.handle("files:openFolder", async () => shell.openPath(filesDir()));

ipcMain.handle("adb:status", async () => getAdbStatus());
ipcMain.handle("adb:forward", async (_event, serial: unknown, localPort: unknown, remotePort: unknown) => {
  if (typeof serial !== "string" || typeof localPort !== "number" || typeof remotePort !== "number") {
    throw new Error("Paramètres ADB invalides");
  }
  return adbForward(serial, localPort, remotePort);
});
ipcMain.handle("adb:reverse", async (_event, serial: unknown, remotePort: unknown, localPort: unknown) => {
  if (typeof serial !== "string" || typeof localPort !== "number" || typeof remotePort !== "number") {
    throw new Error("Paramètres ADB invalides");
  }
  return adbReverse(serial, remotePort, localPort);
});
ipcMain.handle("adb:screencap", async (_event, serial: unknown) => {
  if (typeof serial !== "string") throw new Error("Paramètres ADB invalides");
  return adbScreencap(serial);
});
ipcMain.handle("adb:connect", async (_event, address: unknown) => {
  if (typeof address !== "string") throw new Error("Paramètres ADB invalides");
  return adbConnect(address);
});
ipcMain.handle("adb:pair", async (_event, address: unknown, code: unknown) => {
  if (typeof address !== "string" || typeof code !== "string") throw new Error("Paramètres ADB invalides");
  return adbPair(address, code);
});
ipcMain.handle("adb:openWirelessDebugging", async (_event, serial: unknown) => {
  if (typeof serial !== "string") throw new Error("Paramètres ADB invalides");
  return adbOpenWirelessDebugging(serial);
});

ipcMain.handle("pc:command", async (_event, command: unknown) => {
  if (typeof command !== "string") throw new Error("Commande invalide");
  return executePcCommand(command);
});

ipcMain.handle("phone:command", async (_event, command: unknown) => {
  if (typeof command !== "string") throw new Error("Commande invalide");
  const allowed = ["ring", "stop_ring", "lock"];
  if (!allowed.includes(command)) throw new Error("Commande téléphone non autorisée");
  const sent = pairingServer?.sendPhoneCommand(command) ?? false;
  return { ok: sent, error: sent ? undefined : "Aucun téléphone connecté" };
});

ipcMain.handle("data:contacts", () => contacts);
ipcMain.handle("data:calendar", () => calendar);
ipcMain.handle("data:photos", () => photos);
ipcMain.handle("data:capture", () => capture);
ipcMain.handle("data:requestContacts", () => pairingServer?.requestContacts() ?? false);
ipcMain.handle("data:addContact", (_event, name: unknown, phone: unknown) => {
  if (typeof name !== "string" || typeof phone !== "string") throw new Error("Contact invalide");
  const n = name.trim().slice(0, 120);
  const p = phone.trim().slice(0, 60);
  if (!n || !p) throw new Error("Nom et numéro requis");
  return pairingServer?.addContact(n, p) ?? false;
});
ipcMain.handle("data:requestCalendar", () => pairingServer?.requestCalendar() ?? false);
ipcMain.handle("data:requestPhotos", () => pairingServer?.requestPhotos() ?? false);
ipcMain.handle("data:requestCapture", () => pairingServer?.requestCapture() ?? false);

ipcMain.handle("pairing:unpair", () => {
  pairingServer?.setOffer(null);
  pairingServer?.forgetAll();
  setPairingState(NOT_PAIRED);
  setDeviceState(NO_DEVICE);
  notifications = [];
  smsMessages = [];
  clearPendingFiles();
  broadcast("sms:update", smsMessages);
  return pairingState;
});

ipcMain.handle("pairing:prepare", (_event, requestedHost?: unknown) => {
  const candidates = lanIPv4Candidates();
  const host =
    typeof requestedHost === "string" && candidates.some((c) => c.address === requestedHost)
      ? requestedHost
      : lanIPv4();
  if (!host) throw new Error("Aucune connexion réseau locale : connectez le PC au même Wi-Fi que le téléphone");
  const offer = createOffer(host, PAIRING_PORT, certFingerprint);
  pairingServer?.setOffer(offer);
  return {
    uri: buildPairingUri(offer),
    code: offer.code,
    expiresAtMs: offer.expiresAtMs,
    host,
    hosts: candidates,
  };
});

app.whenReady().then(async () => {
  loadSettings();

  const identity = loadOrCreateIdentity(path.join(app.getPath("userData"), "tls"));
  certFingerprint = identity.fingerprint;

  pairingServer = new PairingServer({
    port: PAIRING_PORT,
    cert: identity.cert,
    key: identity.key,
    devicesFile: path.join(app.getPath("userData"), "devices.json"),
    onPaired: () => setPairingState({ paired: true, deviceName: pairingState.deviceName ?? "Téléphone Android", brand: pairingState.brand ?? null, model: pairingState.model ?? null, androidVersion: pairingState.androidVersion ?? null, androidRelease: pairingState.androidRelease ?? null, ip_address: pairingState.ip_address ?? null, pairedAt: Date.now() }),
    onDeviceInfo: (info) => setPairingState({ ...pairingState, paired: true, deviceName: info.deviceName || pairingState.deviceName || "Téléphone Android", brand: info.brand ?? pairingState.brand ?? null, model: info.model ?? pairingState.model ?? null, androidVersion: info.androidVersion ?? pairingState.androidVersion ?? null, androidRelease: info.androidRelease ?? pairingState.androidRelease ?? null, ip_address: info.ip_address ?? pairingState.ip_address ?? null, pairedAt: pairingState.pairedAt ?? Date.now() }),
    onStatus: (status) => setDeviceState({ ...deviceState, connected: true, status, updatedAt: Date.now() }),
    onLatency: (latencyMs) => setDeviceState({ ...deviceState, connected: true, latencyMs }),
    onAppSource: (source: PhoneAppSource) => {
      seenApps.set(source.package, source.app);
      saveSettings();
      broadcastApps();
    },
    onNotification: (notification) => {
      notifications = [notification, ...notifications].slice(0, MAX_NOTIFICATIONS);
      broadcast("notification:new", notification);
    },
    onSms: (sms: SmsInfo) => {
      if (!smsEnabled) return;
      const key = `${sms.address}:${sms.id}`;
      const next = smsMessages.filter((m) => `${m.address}:${m.id}` !== key);
      smsMessages = [sms, ...next]
        .sort((a, b) => b.timestamp_ms - a.timestamp_ms)
        .slice(0, MAX_SMS);
      broadcast("sms:update", smsMessages);
    },
    onSmsResult: (result: SmsResult) => broadcast("sms:result", result),
    onFileOffer: (offer: FileOffer) => {
      fileOffers = [...fileOffers.filter((o) => o.id !== offer.id), offer];
      broadcastFiles();
    },
    onFileReceived: (file: ReceivedFile) => {
      void writeReceivedFile(file);
    },
    onFileResult: (result: FileResult) => {
      fileOffers = fileOffers.filter((o) => o.id !== result.id);
      fileProgress.delete(result.id);
      if (!result.ok && result.error && !fileHistory.some((f) => f.id === result.id)) {
        fileHistory = [
          { id: result.id, name: "Transfert échoué", size: 0, direction: "out" as const, path: null, timestamp_ms: Date.now(), error: result.error },
          ...fileHistory,
        ].slice(0, MAX_FILES);
      }
      broadcastFiles();
    },
    onFileCancelled: ({ id }) => {
      fileOffers = fileOffers.filter((o) => o.id !== id);
      fileProgress.delete(id);
      broadcastFiles();
    },
    onFileProgress: (progress: FileProgress) => {
      fileProgress.set(progress.id, progress);
      broadcastFiles();
    },
    onPcCommand: (command, replyResult) => {
      void executePcCommand(command).then((r) => replyResult(r.ok, r.error));
    },
    onContacts: (items) => { contacts = items; broadcast("data:contacts", contacts); },
    onContactAddResult: (result) => { broadcast("data:contactAddResult", result); if (result.ok) pairingServer?.requestContacts(); },
    onCalendar: (items) => { calendar = items; broadcast("data:calendar", calendar); },
    onPhotos: (items) => { photos = items; broadcast("data:photos", photos); },
    onCaptureResult: (result) => { capture = result; broadcast("data:capture", capture); },
    onSessionChange: (connected) => {
      setDeviceState({ ...deviceState, connected, latencyMs: connected ? deviceState.latencyMs : null });
      if (!connected) clearPendingFiles();
    },
  });
  await pairingServer.start();
  pairingServer.setAllowedPackages(allowedPackages);
  pairingServer.setSmsEnabled(smsEnabled);
  advertiser.start(PAIRING_PORT, certFingerprint);

  // Un appareil déjà appairé reste connu après redémarrage.
  const [saved] = pairingServer.trustedDevices();
  if (saved) pairingState = { paired: true, deviceName: saved.name, brand: (saved as any).brand ?? null, model: (saved as any).model ?? null, androidVersion: (saved as any).androidVersion ?? null, androidRelease: (saved as any).androidRelease ?? null, ip_address: (saved as any).ip_address ?? null, pairedAt: saved.pairedAt };

  createWindow();
  createTray();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else mainWindow?.show();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin" && quitting) app.quit();
});

app.on("before-quit", () => {
  quitting = true;
  advertiser.stop();
  void pairingServer?.stop();
});
