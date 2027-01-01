// Pont Bluetooth RFCOMM Windows : compile BtRfcommBridge.cs à la demande avec csc.exe
// (.NET Framework déjà présent sur Windows), puis relie le canal RFCOMM au relais TCP
// local du PairingServer. Aucune dépendance npm supplémentaire.
import * as fs from "fs";
import * as path from "path";
import { ChildProcess, execFile, spawn } from "child_process";
import { app } from "electron";

export interface BluetoothBridgeInfo {
  mac: string;
  channel: number;
}

function findCsc(): string | null {
  const candidates = [
    "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe",
    "C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe",
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

function compileBridge(exePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const csc = findCsc();
    if (!csc) {
      reject(new Error("Compilateur .NET (csc.exe) introuvable sur ce PC Windows."));
      return;
    }
    const candidates = [
      path.join(app.getAppPath(), "electron", "BtRfcommBridge.cs"),
      path.join(process.resourcesPath, "app.asar", "electron", "BtRfcommBridge.cs"),
      path.join(process.resourcesPath, "app", "electron", "BtRfcommBridge.cs"),
    ];
    const packagedSource = candidates.find((p) => fs.existsSync(p));
    if (!packagedSource) {
      reject(new Error("Fichier BtRfcommBridge.cs absent de l'application."));
      return;
    }
    const outDir = path.dirname(exePath);
    fs.mkdirSync(outDir, { recursive: true });
    // csc.exe est un processus natif : il ne peut pas lire directement dans app.asar.
    const source = path.join(outDir, "BtRfcommBridge.cs");
    try {
      fs.writeFileSync(source, fs.readFileSync(packagedSource, "utf8"), "utf8");
    } catch (e) {
      reject(new Error(`Extraction du pont Bluetooth impossible : ${(e as Error).message}`));
      return;
    }
    execFile(csc, ["/nologo", `/out:${exePath}`, source], { windowsHide: true }, (err, _stdout, stderr) => {
      if (err) reject(new Error(`Compilation du pont Bluetooth impossible : ${String(stderr || err.message).trim()}`));
      else resolve();
    });
  });
}

/** Gère le processus d'écoute RFCOMM et transmet ses événements au processus principal. */
export class BluetoothBridge {
  private child: ChildProcess | null = null;
  private buffer = "";
  private errBuffer = "";

  constructor(private readonly relayPort: number) {}

  async start(): Promise<BluetoothBridgeInfo> {
    this.stop();
    const exePath = path.join(app.getPath("userData"), "bt-bridge", "BtRfcommBridge.exe");
    // Recompile à chaque démarrage : prend en compte les corrections du pont après mise à jour.
    await compileBridge(exePath);

    return new Promise<BluetoothBridgeInfo>((resolve, reject) => {
      let settled = false;
      const child = spawn(exePath, ["--local-port", String(this.relayPort)], { windowsHide: true });
      this.child = child;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.stop();
          reject(new Error("Le pont Bluetooth RFCOMM ne répond pas (adaptateur désactivé ou déjà occupé)."));
        }
      }, 10_000);

      child.stdout?.on("data", (chunk: Buffer) => {
        this.buffer += chunk.toString("utf8");
        const lines = this.buffer.split(/\r?\n/);
        this.buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (line.startsWith("READY ")) {
            const parts = line.trim().split(/\s+/);
            const mac = parts[1] ?? "";
            const channel = Number(parts[2] ?? 0);
            if (/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(mac) && channel > 0) {
              settled = true;
              clearTimeout(timer);
              resolve({ mac: mac.toUpperCase(), channel });
            } else {
              settled = true;
              clearTimeout(timer);
              this.stop();
              reject(new Error("Adresse ou canal Bluetooth invalide renvoyé par le pont."));
            }
          }
        }
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        this.errBuffer += chunk.toString("utf8");
        if (!settled && this.errBuffer.includes("a echoue")) {
          settled = true;
          clearTimeout(timer);
          this.stop();
          reject(new Error(this.errBuffer.trim().split(/\r?\n/)[0] || "Erreur du pont Bluetooth."));
        }
      });

      child.once("error", (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`Lancement du pont Bluetooth impossible : ${err.message}`));
        }
      });
      child.once("exit", (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`Pont Bluetooth terminé (code ${code}) : ${this.errBuffer.trim() || "adaptateur indisponible"}`));
        }
      });
    });
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    this.buffer = "";
    this.errBuffer = "";
    if (child && child.exitCode === null) {
      try { child.kill(); } catch { /* déjà arrêté */ }
    }
  }
}
