import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } from "electron";
import * as fs from "fs";
import * as path from "path";
import { execFile } from "child_process";
import { buildPairingUri, createOffer, lanIPv4, lanIPv4Candidates, PAIRING_PORT } from "./pairing";
import { loadOrCreateIdentity } from "./tls";
import {
  CaptureResult, CalendarEventInfo, ContactInfo, DeviceStatus, FileOffer, FileProgress, FileResult, MAX_FILE_SIZE,
  PairingServer, PhoneAppSource, PhoneNotification, PhotoInfo, ReceivedFile, SmsInfo, SmsResult,
} from "./pairing-server";
import { adbConnect, adbForward, adbOpenWirelessDebugging, adbPair, adbReverse, adbScreencap, getAdbStatus } from "./adb";
import { executePcCommand } from "./pc-control";
import { PairingOfferHint, PcAdvertiser, PhonePresence } from "./discovery";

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

export interface AutoPairStatusView {
  phoneDetected: boolean;
  state: "waiting" | "detected" | "pairing" | "paired" | "unavailable";
  message: string;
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
let autoPair: AutoPairStatusView = { phoneDetected: false, state: "waiting", message: "En attente de l’APK sur le réseau local…" };
/** Offre locale annoncée en mDNS pour l'appairage automatique (code à 6 chiffres, 2 minutes). */
let autoOffer: PairingOfferHint | null = null;
let notifications: PhoneNotification[] = [];
/** SMS conservés en mémoire, activés par défaut (désactivables à tout moment dans Messagerie). */
let smsEnabled = true;
let smsMessages: SmsInfo[] = [];
let fileOffers: FileOffer[] = [];
let fileHistory: FileHistoryView[] = [];
const fileProgress = new Map<number, FileProgress>();
let contacts: ContactInfo[] = [];
let calendar: CalendarEventInfo[] = [];
let photos: PhotoInfo[] = [];
let capture: CaptureResult | null = null;
/** Données d’image complète des photos (clé : id), demandées au téléphone. */
const photoDataCache = new Map<string, { id: string; mime: string; data: string }>();
const pendingPhotoRequests = new Map<string, { resolve: (data: { id: string; mime: string; data: string }) => void; reject: (error: Error) => void }>();
/** État de l’appel sur le téléphone (null = aucun appel en cours). */
interface CallStateView { state: string; number?: string; startedAt: number }
let callState: CallStateView | null = null;
let callWindow: BrowserWindow | null = null;
let nextCallId = 1;
/** Applications autorisées : refusé par défaut, donc aucune notification n'est transférée sans choix explicite. */
let allowedPackages: string[] = [];
/** Vrai (défaut) : toutes les notifications du téléphone sont copiées sur le PC, quelles que soient les applications. */
let notificationsAll = true;
/** Vrai si l'utilisateur a refusé l'invitation UAC du pare-feu (on ne le relance pas à chaque démarrage). */
let firewallDeclined = false;
/** Vrai dès la première tentative de vérification du pare-feu (une seule tentative par lancement). */
let firewallChecked = false;
/** Nom de la règle de pare-feu Windows (entrée, port d'appairage TCP). */
const FIREWALL_RULE = "KI-MOBILE";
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

function setAutoPair(next: AutoPairStatusView): void {
  autoPair = next;
  broadcast("pairing:autoStatus", autoPair);
}

/** Crée une offre d'appairage (même logique que le QR code, réutilisée pour l'auto-appairage local). */
function prepareOffer(requestedHost?: string) {
  const candidates = lanIPv4Candidates();
  const custom = typeof requestedHost === "string" ? requestedHost.trim() : "";
  const host = custom && (candidates.some((c) => c.address === custom) || /^[A-Za-z0-9.-]+$/.test(custom))
    ? custom
    : lanIPv4();
  if (!host) throw new Error("Aucune connexion réseau locale : connectez le PC au même Wi-Fi que le téléphone");
  const offer = createOffer(host, PAIRING_PORT, certFingerprint);
  return { offer, host, candidates, uri: buildPairingUri(offer) };
}

/**
 * Détection de l'APK sur le réseau local :
 * - APK ouvert et déjà appairé → le téléphone reconnecte avec son jeton, aucun QR.
 * - APK ouvert et PC sans appareil de confiance → offre locale courte annoncée en mDNS
 *   pour que l'APK s'apparie automatiquement (même réseau, empreinte TLS vérifiée).
 * - APK fermé → message invitant à ouvrir l'app puis « Reconnecter » ou « Scanner le QR ».
 */
function handlePhonePresence(phones: PhonePresence[]): void {
  const detected = phones.length > 0;
  if (deviceState.connected) {
    setAutoPair({ phoneDetected: detected, state: "paired", message: "Téléphone connecté." });
    return;
  }
  if (!detected) {
    if (autoOffer) {
      autoOffer = null;
      pairingServer?.setOffer(null);
      advertiser.setOffer(null);
    }
    setAutoPair({
      phoneDetected: false,
      state: "waiting",
      message: pairingState.paired
        ? "APK non détecté : ouvrez KI-MOBILE sur le téléphone (reconnexion automatique), ou utilisez « Reconnecter » / « Scanner le QR »."
        : "APK non détecté : ouvrez KI-MOBILE sur le téléphone puis « Reconnecter » ou « Scanner le QR ».",
    });
    return;
  }
  if (pairingState.paired) {
    setAutoPair({
      phoneDetected: true,
      state: "detected",
      message: "APK détecté sur le réseau : reconnexion automatique avec le jeton enregistré…",
    });
    return;
  }
  if (!autoOffer || autoOffer.expiresAtMs - Date.now() < 30_000) {
    try {
      const { offer } = prepareOffer();
      autoOffer = { code: offer.code, expiresAtMs: offer.expiresAtMs };
      pairingServer?.setOffer(offer);
      advertiser.setOffer(autoOffer);
      setAutoPair({
        phoneDetected: true,
        state: "pairing",
        message: `APK détecté : appairage automatique en cours (code ${offer.code})…`,
      });
    } catch (err) {
      setAutoPair({
        phoneDetected: true,
        state: "unavailable",
        message: err instanceof Error ? err.message : "Impossible de préparer l’appairage automatique",
      });
    }
  }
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

/** HTML autonome de la fenêtre d’appel (fichier écrit dans le profil utilisateur). */
const CALL_WINDOW_HTML = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>Appel</title>
<style>
  html,body{margin:0;height:100%;font-family:"Segoe UI",system-ui,sans-serif;background:#0f172a;color:#e2e8f0;-webkit-user-select:none;user-select:none}
  body{display:flex;flex-direction:column;align-items:stretch;justify-content:center;text-align:center;gap:6px;padding:18px}
  .label{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#94a3b8}
  .number{font-size:24px;font-weight:700;color:#f8fafc;word-break:break-all}
  .hint{font-size:13px;color:#94a3b8;min-height:18px}
  .err{font-size:13px;color:#f87171;min-height:18px}
  .actions{display:flex;gap:14px;justify-content:center;margin-top:12px}
  button{border:0;border-radius:999px;padding:11px 24px;font-size:15px;font-weight:600;color:#fff;cursor:pointer;font-family:inherit}
  button:hover{filter:brightness(1.1)}
  .accept{background:#16a34a}
  .refuse,.end{background:#dc2626}
</style>
</head>
<body>
  <div class="label" id="label">Appel</div>
  <div class="number" id="number">—</div>
  <div class="hint" id="hint"></div>
  <div class="err" id="err"></div>
  <div class="actions" id="actions"></div>
<script>
(function () {
  var api = window.kimobile && window.kimobile.call;
  function el(id) { return document.getElementById(id); }
  function button(text, cls, fn) {
    var b = document.createElement("button");
    b.className = cls; b.textContent = text;
    b.onclick = function () {
      el("err").textContent = "";
      try { var p = fn(); if (p && p.catch) p.catch(function (e) { el("err").textContent = (e && e.message) || "Action impossible"; }); }
      catch (e) { el("err").textContent = (e && e.message) || "Action impossible"; }
    };
    el("actions").appendChild(b);
  }
  function render(s) {
    var state = s && s.state;
    var ringing = state === "ringing";
    var active = state === "offhook";
    el("label").textContent = ringing ? "Appel entrant" : active ? "En communication" : "Appel terminé";
    el("number").textContent = (s && s.number) || "Numéro inconnu";
    el("hint").textContent = ringing ? "Le téléphone sonne." : active ? "Appareil en ligne." : "";
    el("actions").innerHTML = "";
    if (ringing) {
      button("Décrocher", "accept", function () { return api.control("accept"); });
      button("Refuser", "refuse", function () { return api.control("end"); });
    } else if (active) {
      button("Raccrocher", "end", function () { return api.control("end"); });
    }
  }
  if (!api) { el("err").textContent = "Interface indisponible."; return; }
  api.state().then(render).catch(function () {});
  api.onState(render);
})();
</script>
</body>
</html>`;

/** Affiche (ou met à jour) la fenêtre Windows de l’appel ; la ferme quand l’appel est terminé. */
function syncCallWindow(): void {
  if (!callState) {
    if (callWindow && !callWindow.isDestroyed()) callWindow.close();
    callWindow = null;
    return;
  }
  if (callWindow && !callWindow.isDestroyed()) {
    callWindow.webContents.send("call:state", callState);
    callWindow.show();
    callWindow.focus();
    return;
  }
  try {
    const htmlPath = path.join(app.getPath("userData"), "call-window.html");
    fs.writeFileSync(htmlPath, CALL_WINDOW_HTML, "utf8");
    const win = new BrowserWindow({
      width: 360,
      height: 240,
      resizable: false,
      minimizable: false,
      maximizable: false,
      alwaysOnTop: true,
      title: "KI-MOBILE — Appel",
      backgroundColor: "#0f172a",
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.setAlwaysOnTop(true, "screen-saver");
    win.on("closed", () => { if (callWindow === win) callWindow = null; });
    void win.loadFile(htmlPath);
    callWindow = win;
  } catch (err) {
    console.error("Fenêtre d'appel impossible :", err);
    callWindow = null;
  }
}

/** Met à jour l’état d’appel (null = terminé) et la fenêtre associée. */
function setCallState(next: { state: string; number?: string } | null): void {
  callState = next && next.state !== "idle" ? { ...next, startedAt: Date.now() } : null;
  broadcast("call:state", callState);
  syncCallWindow();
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
      notificationsAll?: unknown;
      firewallDeclined?: unknown;
      startupConfigured?: unknown;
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
    smsEnabled = data.smsEnabled !== false;
    // Absent du fichier : toutes les notifications (choix explicite de l'utilisateur).
    notificationsAll = data.notificationsAll !== false;
    firewallDeclined = data.firewallDeclined === true;
    // Lancement automatique au démarrage de Windows (portable : pas d'installeur).
    if (process.platform === "win32" && data.startupConfigured !== true) {
      try {
        app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: [] });
      } catch (err) {
        console.error("Démarrage automatique :", err);
      }
    }
  } catch {
    // Premier lancement : activer le démarrage automatique par défaut.
    if (process.platform === "win32") {
      try { app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: [] }); } catch { /* ignore */ }
    }
    // Premier lancement ou fichier illisible : aucun partage de données sensibles par défaut.
  }
}

function saveSettings(): void {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(
      settingsPath(),
      JSON.stringify({ allowedPackages, knownApps: Object.fromEntries(seenApps), smsEnabled, notificationsAll, firewallDeclined, startupConfigured: true }, null, 2),
    );
  } catch (err) {
    console.error("Impossible d'enregistrer les réglages :", err);
  }
}

/** Règles de pare-feu nécessaires : appairage wss + découverte mDNS (DNS-SD). */
interface FirewallRuleSpec { name: string; protocol: "TCP" | "UDP"; port: number; }
const FIREWALL_RULES: FirewallRuleSpec[] = [
  { name: FIREWALL_RULE, protocol: "TCP", port: PAIRING_PORT },
  { name: "KI-MOBILE mDNS", protocol: "UDP", port: 5353 },
];

/** Interroge le pare-feu Windows : la règle existe-t-elle ? */
function firewallRuleExists(rule: FirewallRuleSpec): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      "netsh.exe",
      ["advfirewall", "firewall", "show", "rule", `name=${rule.name}`],
      { timeout: 10_000, windowsHide: true },
      (_err, stdout) => resolve(String(stdout ?? "").includes(String(rule.port))),
    );
  });
}

/**
 * Autorise automatiquement l'exe dans le pare-feu Windows :
 * - TCP 8765 pour la connexion wss avec le téléphone ;
 * - UDP 5353 pour la découverte mDNS (_kimobile._tcp) quand le PC change de réseau.
 * Une seule invitation UAC ; si l'utilisateur la refuse, on ne la relance plus au prochain démarrage.
 */
async function ensureFirewallRule(): Promise<void> {
  if (process.platform !== "win32" || firewallChecked) return;
  firewallChecked = true;
  try {
    const checks = await Promise.all(FIREWALL_RULES.map((r) => firewallRuleExists(r)));
    const missing = FIREWALL_RULES.filter((_r, i) => !checks[i]);
    if (missing.length === 0) return;
    if (firewallDeclined) {
      console.warn("Pare-feu : certaines règles KI-MOBILE sont absentes (refusées précédemment).");
      return;
    }
    const scriptPath = path.join(app.getPath("userData"), "firewall-rules.ps1");
    const lines = missing.map(
      (r) => `netsh advfirewall firewall add rule name="${r.name}" dir=in action=allow protocol=${r.protocol} localport=${r.port} enable=yes profile=any`,
    );
    fs.writeFileSync(scriptPath, lines.join("\r\n") + "\r\n", "utf8");
    await new Promise<void>((resolve) => {
      execFile(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", `Start-Process -FilePath powershell.exe -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File "${scriptPath}"' -Verb RunAs -Wait`],
        { timeout: 60_000, windowsHide: true },
        (err) => {
          if (err) console.warn("Pare-feu : invitation UAC refusée ou impossible :", err.message);
          resolve();
        },
      );
    });
    let ok = true;
    for (let attempt = 0; attempt < 12; attempt++) {
      const after = await Promise.all(missing.map((r) => firewallRuleExists(r)));
      if (after.every(Boolean)) {
        console.log("Pare-feu : règles KI-MOBILE (TCP 8765, UDP 5353) ouvertes.");
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    ok = false;
    if (!ok) {
      firewallDeclined = true;
      saveSettings();
      console.error("Pare-feu : impossible de créer toutes les règles KI-MOBILE.");
    }
  } catch (err) {
    console.error("Pare-feu :", err);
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
ipcMain.handle("notifications:all", () => notificationsAll);
ipcMain.handle("notifications:setAll", (_event, enabled: unknown) => {
  if (typeof enabled !== "boolean") throw new Error("Valeur invalide");
  notificationsAll = enabled;
  saveSettings();
  pairingServer?.setNotificationsAll(notificationsAll);
  broadcast("notifications:all", notificationsAll);
  return notificationsAll;
});
ipcMain.handle("notifications:clear", () => {
  notifications = [];
  broadcast("notifications:cleared", null);
  return true;
});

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

/** Démarrage automatique avec Windows (ouverture de session). */
ipcMain.handle("startup:get", () => {
  if (process.platform !== "win32") return false;
  return app.getLoginItemSettings().openAtLogin;
});
ipcMain.handle("startup:set", (_event, enabled: unknown) => {
  if (process.platform !== "win32") throw new Error("Uniquement disponible sur Windows");
  if (typeof enabled !== "boolean") throw new Error("Valeur invalide");
  // Lance l'exe directement au démarrage de session (fonctionne aussi en portable).
  app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args: [] });
  return app.getLoginItemSettings().openAtLogin;
});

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

/** Passe un appel depuis le téléphone appairé (retourne l’identifiant de la demande). */
ipcMain.handle("call:start", (_event, number: unknown) => {
  if (typeof number !== "string") throw new Error("Numéro invalide");
  const clean = number.trim().slice(0, 30);
  if (!/^[+\d][\d\s().-]{2,24}$/.test(clean)) throw new Error("Numéro invalide");
  const id = nextCallId++;
  const sent = pairingServer?.sendCallRequest(id, clean) ?? false;
  if (!sent) throw new Error("Aucun téléphone connecté pour appeler");
  return id;
});

/** Décroche ou raccroche l’appel en cours sur le téléphone. */
ipcMain.handle("call:control", (_event, action: unknown) => {
  if (action !== "accept" && action !== "end") throw new Error("Action d’appel invalide");
  const sent = pairingServer?.sendCallControl(action) ?? false;
  if (!sent) throw new Error("Aucun téléphone connecté");
  return true;
});

ipcMain.handle("call:state", () => callState);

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
ipcMain.handle("data:photo", (_event, id: unknown) => {
  if (typeof id !== "string") throw new Error("id invalide");
  const cached = photoDataCache.get(id);
  if (cached) return cached;
  return new Promise<{ id: string; mime: string; data: string }>((resolve, reject) => {
    if (!pairingServer) {
      reject(new Error("Aucun téléphone connecté"));
      return;
    }
    const timer = setTimeout(() => {
      pendingPhotoRequests.delete(id);
      reject(new Error("Délai dépassé"));
    }, 15_000);
    pendingPhotoRequests.set(id, {
      resolve: (data) => {
        clearTimeout(timer);
        pendingPhotoRequests.delete(id);
        resolve(data);
      },
      reject: (error) => {
        clearTimeout(timer);
        pendingPhotoRequests.delete(id);
        reject(error);
      },
    });
    pairingServer.requestPhoto(id);
  });
});
ipcMain.handle("data:deletePhoto", (_event, id: unknown) => {
  if (typeof id !== "string") throw new Error("id invalide");
  return pairingServer?.deletePhoto(id) ?? false;
});
/** Enregistre l’image complète d’une photo sur le PC (boîte de dialogue « Enregistrer sous »). */
ipcMain.handle("data:savePhoto", async (_event, id: unknown, name: unknown) => {
  if (typeof id !== "string") throw new Error("id invalide");
  const data = photoDataCache.get(id);
  if (!data) throw new Error("Photo non chargée : clique d’abord sur la photo");
  const ext = data.mime === "image/png" ? "png" : data.mime === "image/webp" ? "webp" : "jpg";
  const base = (typeof name === "string" && name.trim() ? name.trim().replace(/[\\/:*?"<>|]/g, "_") : `photo-${id}`).slice(0, 120);
  const result = await dialog.showSaveDialog({
    title: "Enregistrer la photo",
    defaultPath: path.join(app.getPath("pictures"), base.endsWith(`.${ext}`) ? base : `${base}.${ext}`),
    filters: [{ name: "Images", extensions: [ext] }],
  });
  if (result.canceled || !result.filePath) return false;
  await fs.promises.writeFile(result.filePath, Buffer.from(data.data, "base64"));
  return true;
});

ipcMain.handle("pairing:unpair", () => {
  autoOffer = null;
  advertiser.setOffer(null);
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
  const { offer, host, candidates, uri } = prepareOffer(typeof requestedHost === "string" ? requestedHost : undefined);
  autoOffer = null;
  pairingServer?.setOffer(offer);
  advertiser.setOffer({ code: offer.code, expiresAtMs: offer.expiresAtMs });
  return {
    uri,
    code: offer.code,
    expiresAtMs: offer.expiresAtMs,
    host,
    hosts: candidates,
  };
});

ipcMain.handle("pairing:autoStatus", () => autoPair);
ipcMain.handle("pairing:autoCheck", () => {
  handlePhonePresence(advertiser.currentPhones());
  return autoPair;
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
    onPaired: () => {
      autoOffer = null;
      advertiser.setOffer(null);
      setAutoPair({ phoneDetected: true, state: "paired", message: "Appairage réussi : téléphone connecté." });
      setPairingState({ paired: true, deviceName: pairingState.deviceName ?? "Téléphone Android", brand: pairingState.brand ?? null, model: pairingState.model ?? null, androidVersion: pairingState.androidVersion ?? null, androidRelease: pairingState.androidRelease ?? null, ip_address: pairingState.ip_address ?? null, pairedAt: Date.now() });
    },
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
    onPhotoData: (data) => {
      photoDataCache.set(data.id, data);
      broadcast("data:photoData", data);
      const pending = pendingPhotoRequests.get(data.id);
      if (pending) {
        pendingPhotoRequests.delete(data.id);
        pending.resolve(data);
      }
    },
    onCaptureResult: (result) => { capture = result; broadcast("data:capture", capture); },
    onCallResult: (result) => { broadcast("call:result", result); },
    onCallState: (state) => { setCallState(state); },
    onSessionChange: (connected) => {
      setDeviceState({ ...deviceState, connected, latencyMs: connected ? deviceState.latencyMs : null });
      if (connected) {
        autoOffer = null;
        advertiser.setOffer(null);
        setAutoPair({ phoneDetected: true, state: "paired", message: "Téléphone connecté." });
      } else {
        clearPendingFiles();
        setCallState(null);
        handlePhonePresence(advertiser.currentPhones());
      }
    },
  });
  await pairingServer.start();
  pairingServer.setAllowedPackages(allowedPackages);
  pairingServer.setNotificationsAll(notificationsAll);
  pairingServer.setSmsEnabled(smsEnabled);
  advertiser.start(PAIRING_PORT, certFingerprint);
  advertiser.watchPhones(handlePhonePresence);

  // Un appareil déjà appairé reste connu après redémarrage.
  const [saved] = pairingServer.trustedDevices();
  if (saved) pairingState = { paired: true, deviceName: saved.name, brand: (saved as any).brand ?? null, model: (saved as any).model ?? null, androidVersion: (saved as any).androidVersion ?? null, androidRelease: (saved as any).androidRelease ?? null, ip_address: (saved as any).ip_address ?? null, pairedAt: saved.pairedAt };
  handlePhonePresence(advertiser.currentPhones());

  createWindow();
  createTray();
  // Autorise l'exe dans le pare-feu Windows (une seule invitation UAC).
  void ensureFirewallRule();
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
