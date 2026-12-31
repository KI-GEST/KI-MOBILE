// Détection et pont USB via ADB (Android Debug Bridge). Optionnel : ne nécessite pas le SDK Android.
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);
const ADB_TIMEOUT_MS = 8_000;
const MAX_OUTPUT = 1024 * 1024;
const SCREENCAP_TIMEOUT_MS = 12_000;
const MAX_SCREENCAP = 12 * 1024 * 1024;

export interface AdbDevice {
  serial: string;
  state: string;
  model?: string;
}

export interface AdbStatus {
  available: boolean;
  adbPath: string | null;
  devices: AdbDevice[];
  error?: string;
}

export interface AdbForwardResult {
  ok: boolean;
  message: string;
}

function parseDevices(text: string): AdbDevice[] {
  const devices: AdbDevice[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("List of devices") || trimmed.startsWith("*")) continue;
    const parts = trimmed.split(/\s+/);
    const serial = parts[0];
    const state = parts[1] ?? "unknown";
    if (!serial) continue;
    const modelPart = parts.find((p) => p.startsWith("model:"));
    devices.push({
      serial,
      state,
      ...(modelPart ? { model: modelPart.slice("model:".length).replace(/_/g, " ") } : {}),
    });
  }
  return devices;
}

async function runAdb(adbPath: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync(adbPath, args, {
    timeout: ADB_TIMEOUT_MS,
    maxBuffer: MAX_OUTPUT,
    windowsHide: true,
  });
  return { stdout: String(stdout ?? ""), stderr: String(stderr ?? "") };
}

async function resolveAdbPath(): Promise<string | null> {
  const home = process.env.LOCALAPPDATA ?? "";
  const candidates = [
    "adb",
    "adb.exe",
    process.env.ANDROID_HOME ? `${process.env.ANDROID_HOME}\\platform-tools\\adb.exe` : "",
    process.env.ANDROID_SDK_ROOT ? `${process.env.ANDROID_SDK_ROOT}\\platform-tools\\adb.exe` : "",
    home ? `${home}\\Android\\Sdk\\platform-tools\\adb.exe` : "",
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      await runAdb(candidate, ["version"]);
      return candidate;
    } catch {
      // suivant
    }
  }
  return null;
}

export async function getAdbStatus(): Promise<AdbStatus> {
  const adbPath = await resolveAdbPath();
  if (!adbPath) {
    return { available: false, adbPath: null, devices: [], error: "ADB introuvable (installez Android Platform-Tools ou ajoutez adb au PATH)." };
  }
  try {
    const { stdout } = await runAdb(adbPath, ["devices", "-l"]);
    return { available: true, adbPath, devices: parseDevices(stdout) };
  } catch (err) {
    return {
      available: true,
      adbPath,
      devices: [],
      error: err instanceof Error ? err.message : "Impossible d'interroger ADB",
    };
  }
}

/** Redirige le port TCP local vers le port du téléphone (USB) pour rejoindre le serveur/port cible. */
export async function adbForward(serial: string, localPort: number, remotePort: number): Promise<AdbForwardResult> {
  const adbPath = await resolveAdbPath();
  if (!adbPath) return { ok: false, message: "ADB introuvable." };
  if (!/^[A-Za-z0-9._:-]+$/.test(serial)) return { ok: false, message: "Numéro de série ADB invalide." };
  if (!Number.isInteger(localPort) || !Number.isInteger(remotePort) || localPort <= 0 || remotePort <= 0) {
    return { ok: false, message: "Port invalide." };
  }
  try {
    await runAdb(adbPath, ["-s", serial, "forward", `tcp:${localPort}`, `tcp:${remotePort}`]);
    return { ok: true, message: `Redirection USB active : localhost:${localPort} → appareil:${remotePort} (${serial})` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Échec de adb forward" };
  }
}

export async function adbReverse(serial: string, remotePort: number, localPort: number): Promise<AdbForwardResult> {
  const adbPath = await resolveAdbPath();
  if (!adbPath) return { ok: false, message: "ADB introuvable." };
  if (!/^[A-Za-z0-9._:-]+$/.test(serial)) return { ok: false, message: "Numéro de série ADB invalide." };
  if (!Number.isInteger(localPort) || !Number.isInteger(remotePort) || localPort <= 0 || remotePort <= 0) {
    return { ok: false, message: "Port invalide." };
  }
  try {
    await runAdb(adbPath, ["-s", serial, "reverse", `tcp:${remotePort}`, `tcp:${localPort}`]);
    return { ok: true, message: `Reverse USB actif : appareil:${remotePort} → PC:${localPort} (${serial})` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Échec de adb reverse" };
  }
}

export async function adbConnect(address: string): Promise<AdbForwardResult> {
  const adbPath = await resolveAdbPath();
  if (!adbPath) return { ok: false, message: "ADB introuvable." };
  if (!/^[A-Za-z0-9.\-:\[\]]+$/.test(address)) return { ok: false, message: "Adresse ADB invalide." };
  try {
    const { stdout, stderr } = await runAdb(adbPath, ["connect", address]);
    const msg = (stdout || stderr || "").trim();
    return { ok: !/unable|failed|cannot/i.test(msg), message: msg || `Connexion ADB demandée: ${address}` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Échec adb connect" };
  }
}

export async function adbPair(address: string, code: string): Promise<AdbForwardResult> {
  const adbPath = await resolveAdbPath();
  if (!adbPath) return { ok: false, message: "ADB introuvable." };
  if (!/^[A-Za-z0-9.\-:\[\]]+$/.test(address)) return { ok: false, message: "Adresse ADB invalide." };
  if (!/^\d{6}$/.test(code.trim())) return { ok: false, message: "Code d'association invalide (6 chiffres)." };
  try {
    const { stdout, stderr } = await runAdb(adbPath, ["pair", address, code.trim()]);
    const msg = (stdout || stderr || "").trim();
    return { ok: /success|paired/i.test(msg), message: msg || `Association demandée: ${address}` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Échec adb pair" };
  }
}

export async function adbOpenWirelessDebugging(serial: string): Promise<AdbForwardResult> {
  const adbPath = await resolveAdbPath();
  if (!adbPath) return { ok: false, message: "ADB introuvable." };
  if (!/^[A-Za-z0-9._:-]+$/.test(serial)) return { ok: false, message: "Numéro de série ADB invalide." };
  try {
    // Ouvre la page "Débogage sans fil" (Android 11+). Fallback vers options développeur.
    try {
      await runAdb(adbPath, ["-s", serial, "shell", "am", "start", "-a", "android.settings.WIRELESS_DEBUGGING_SETTINGS"]);
      return { ok: true, message: "Page Débogage sans fil ouverte sur le téléphone." };
    } catch {
      await runAdb(adbPath, ["-s", serial, "shell", "am", "start", "-a", "android.settings.APPLICATION_DEVELOPMENT_SETTINGS"]);
      return { ok: true, message: "Options développeur ouvertes sur le téléphone (ouvre Débogage sans fil)." };
    }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Impossible d'ouvrir les réglages" };
  }
}

function runScreencap(adbPath: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      adbPath,
      args,
      { timeout: SCREENCAP_TIMEOUT_MS, maxBuffer: MAX_SCREENCAP, windowsHide: true, encoding: "buffer" as unknown as undefined },
      (err, stdout) => {
        if (err) return reject(err);
        resolve(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout as unknown as string));
      },
    );
  });
}

function isPng(buf: Buffer): boolean {
  return buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

export async function adbScreencap(serial: string): Promise<{ ok: boolean; data?: string; mime?: string; error?: string }> {
  const adbPath = await resolveAdbPath();
  if (!adbPath) return { ok: false, error: "ADB introuvable." };
  if (!/^[A-Za-z0-9._:-]+$/.test(serial)) return { ok: false, error: "Numéro de série ADB invalide." };
  let lastError = "Échec capture ADB";
  // Le numéro de série mDNS (_adb-tls-connect._tcp) peut changer : on retente sans -s
  // s'il n'y a qu'un seul appareil, puis avec `shell screencap` en réparant les fins de ligne Windows.
  for (const args of [
    ["-s", serial, "exec-out", "screencap", "-p"],
    ["exec-out", "screencap", "-p"],
    ["-s", serial, "shell", "screencap", "-p"],
    ["shell", "screencap", "-p"],
  ]) {
    try {
      let buf = await runScreencap(adbPath, args);
      if (!isPng(buf)) buf = Buffer.from(buf.toString("binary").replace(/\r\n/g, "\n"), "binary");
      if (isPng(buf)) return { ok: true, data: buf.toString("base64"), mime: "image/png" };
      lastError = "Capture vide ou invalide.";
    } catch (err) {
      lastError = err instanceof Error ? err.message : "Échec capture ADB";
    }
  }
  return { ok: false, error: lastError };
}

// Exporté pour les tests.
export const _internal = { parseDevices };
