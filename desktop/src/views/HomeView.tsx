import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { PairingDialog } from "../PairingDialog";
import { usePairingState } from "../hooks/usePairingState";
import { useDeviceState } from "../hooks/useDeviceState";
import { useNotifications } from "../hooks/useNotifications";
import { useAdbMirror } from "../hooks/useAdbMirror";
import { DeviceDashboard } from "./DeviceDashboard";

const APK_URL = "https://github.com/KI-GEST/KI-MOBILE/releases/latest";

const QUICK_ACCESS = [
  { label: "Miroir écran", desc: "Voir l’écran du téléphone et demander une capture.", ready: true },
  { label: "Notifications", desc: "Consulter les notifications reçues du téléphone.", ready: true },
  { label: "Messages", desc: "Lire et envoyer des SMS avec double consentement.", ready: true },
  { label: "Fichiers", desc: "Transférer des fichiers entre le PC et Android.", ready: true },
  { label: "Contacts", desc: "Afficher les contacts après autorisation.", ready: true },
  { label: "WhatsApp/Telegram", desc: "Voir les messages reçus via notifications.", ready: true },
];

const PHONE_COMMANDS: { id: string; label: string }[] = [
  { id: "ring", label: "Faire sonner" },
  { id: "stop_ring", label: "Arrêter la sonnerie" },
  { id: "lock", label: "Verrouiller (préparation)" },
];

const STEPS = [
  "Installez l’application KI-MOBILE sur votre téléphone Android.",
  "Connectez le PC et le téléphone au même réseau (ou utilisez Tailscale).",
  "Cliquez sur « Appairer un téléphone », choisissez la bonne IP, puis scannez le QR code.",
];

interface HomeViewProps {
  onNavigate: (view: string) => void;
}

export function HomeView({ onNavigate }: HomeViewProps) {
  const pairing = usePairingState();
  const device = useDeviceState();
  const notifications = useNotifications();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [commandMsg, setCommandMsg] = useState<string | null>(null);
  const [apkQr, setApkQr] = useState("");
  const [mirrorPin, setMirrorPin] = useState("");
  const [adbMsg, setAdbMsg] = useState<string | null>(null);
  const [adbDevices, setAdbDevices] = useState<AdbDeviceView[]>([]);
  const [mirrorSerial, setMirrorSerial] = useState<string | null>(null);
  const mirror = useAdbMirror(mirrorSerial);

  useEffect(() => {
    void QRCode.toDataURL(APK_URL, { margin: 1, width: 168, errorCorrectionLevel: "M" }).then(setApkQr);
  }, []);

  useEffect(() => {
    void refreshAdb();
  }, []);

  useEffect(() => {
    if (pairing.paired) setDialogOpen(false);
  }, [pairing.paired]);

  async function refreshAdb() {
    const status = await window.kimobile?.adb.status();
    if (!status) return;
    const devices = (status.devices ?? []).filter((d) => d.state === "device");
    setAdbDevices(devices);
    if (!mirrorSerial && devices.length === 1) setMirrorSerial(devices[0].serial);
  }

  async function configureMirror() {
    if (!window.kimobile?.adb) return;
    const ip = pairing.ip_address;
    if (!ip) {
      setAdbMsg("IP du téléphone inconnue (l’app doit envoyer son IP dans le hello d’appairage)");
      return;
    }
    if (!/^\d{6}$/.test(mirrorPin.trim())) {
      setAdbMsg("Le code doit contenir exactement 6 chiffres");
      return;
    }
    const address = `${ip}:5555`;
    const pairRes = await window.kimobile.adb.pair(address, mirrorPin.trim());
    if (!pairRes?.ok) {
      setAdbMsg(pairRes?.message ?? "Association ADB refusée");
      return;
    }
    const connectRes = await window.kimobile.adb.connect(address);
    if (!connectRes?.ok) {
      setAdbMsg(connectRes?.message ?? "Connexion ADB refusée");
      return;
    }
    setAdbMsg("Miroir configuré : l’écran du téléphone démarre automatiquement.");
    await refreshAdb();
  }

  async function runPhoneCommand(command: string) {
    const r = await window.kimobile?.control.phone(command);
    setCommandMsg(r?.ok ? `Commande envoyée : ${command}` : `Commande non envoyée : ${r?.error ?? "indisponible"}`);
  }

  const connected = pairing.paired && device.connected;
  const lastPaired = pairing.pairedAt ? new Date(pairing.pairedAt).toLocaleString("fr-FR") : null;

  return (
    <div className="home">
      <section className="card hero">
        <div className="hero-left">
          <h1>KI-MOBILE</h1>
          <p className="muted">
            Pilotez votre téléphone Android depuis Windows. Connexion locale sécurisée, appairage par QR code.
          </p>
        </div>
        <span className={`status-pill ${connected ? "ok" : "off"}`}>
          <span className="dot" />
          {connected ? "Téléphone connecté" : pairing.paired ? "Appairé · hors ligne" : "Aucun téléphone"}
        </span>
      </section>

      {pairing.paired ? (
        <section className="card">
          <div className="card-head">
            <div>
              <h2>{pairing.deviceName}</h2>
              <p className="muted small">Session locale chiffrée (TLS épinglé) · port 8765</p>
            </div>
            <span className="muted right">{connected ? "En ligne" : "Hors ligne"}</span>
          </div>

          <div className="info-grid">
            <div>
              <span className="muted">Appareil</span>
              <strong>{[pairing.brand, pairing.model].filter(Boolean).join(" ") || pairing.deviceName || "—"}</strong>
            </div>
            <div>
              <span className="muted">Android</span>
              <strong>{pairing.androidRelease ? `Android ${pairing.androidRelease}` : pairing.androidVersion ? `API ${pairing.androidVersion}` : "—"}</strong>
            </div>
            <div>
              <span className="muted">Appairage</span>
              <strong>{lastPaired ?? "—"}</strong>
            </div>
            <div>
              <span className="muted">IP téléphone</span>
              <strong>{pairing.ip_address ?? "—"}</strong>
            </div>
          </div>

          <DeviceDashboard />

          <section className="card">
            <div className="card-head">
              <div>
                <h2>Miroir de l’écran (automatique)</h2>
                <p className="muted small">Image de l’écran du téléphone, affichée ici et dans « Miroir écran ».</p>
              </div>
              <span className={`status-pill ${mirrorSerial ? "ok" : "off"}`}>
                <span className="dot" />
                {mirrorSerial ? "Direct actif" : "Direct arrêté"}
              </span>
            </div>
            {pairing.ip_address ? (
              <p className="muted small">IP du téléphone détectée : {pairing.ip_address} (port ADB par défaut : 5555)</p>
            ) : (
              <p className="muted small">IP du téléphone inconnue (l’app doit envoyer son IP dans le hello d’appairage).</p>
            )}
            <div className="toolbar">
              <input
                className="sms-input"
                maxLength={6}
                inputMode="numeric"
                placeholder="Code 6 chiffres (Débogage sans fil)"
                value={mirrorPin}
                onChange={(e) => setMirrorPin(e.target.value)}
                aria-label="Code ADB à 6 chiffres"
              />
              <button className="btn" onClick={() => void configureMirror()} disabled={!pairing.ip_address}>Configurer le miroir</button>
            </div>
            {adbDevices.length > 0 && (
              <p className="muted small">Appareil ADB détecté : {adbDevices.map((d) => d.serial).join(", ")}</p>
            )}
            {adbMsg && <p className="muted small">{adbMsg}</p>}
            {mirror.frame?.ok && mirror.frame.data && mirror.frame.mime ? (
              <div className="mirror-placeholder" style={{ padding: 10, minHeight: 200 }}>
                <img
                  src={`data:${mirror.frame.mime};base64,${mirror.frame.data}`}
                  alt="Écran du téléphone"
                  style={{ maxWidth: "100%", maxHeight: 320, borderRadius: 12, objectFit: "contain" }}
                />
              </div>
            ) : (
              <p className="muted small">
                {mirrorSerial ? (mirror.error ?? "Capture en cours…") : "Aucun appareil ADB : saisis le code 6 chiffres pour configurer le miroir."}
              </p>
            )}
          </section>

          <div className="actions-row" style={{ marginTop: 16 }}>
            <button className="btn primary" onClick={() => onNavigate("Miroir écran")}>Ouvrir le miroir</button>
            <button className="btn" onClick={() => onNavigate("Fichiers")}>Transférer un fichier</button>
            <button className="btn" onClick={() => window.kimobile?.pairing.unpair()}>Dissocier</button>
          </div>
        </section>
      ) : (
        <section className="card">
          <div className="card-head">
            <h2>Démarrer</h2>
            <span className="muted">3 étapes</span>
          </div>
          <ol className="steps">
            {STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <div className="actions-row">
            <button className="btn primary" onClick={() => setDialogOpen(true)} disabled={!window.kimobile}>
              Appairer un téléphone
            </button>
            {!window.kimobile && <span className="muted">Disponible dans l’application de bureau.</span>}
          </div>
        </section>
      )}

      <section>
        <div className="card-head" style={{ marginBottom: 10 }}>
          <h2>Accès rapide</h2>
          <span className="muted">Fonctions disponibles</span>
        </div>
        <div className="tiles">
          {QUICK_ACCESS.map((tile) => (
            <button key={tile.label} className="tile" onClick={() => onNavigate(tile.label)}>
              <div className="tile-top">
                <strong>{tile.label}</strong>
                <span className={`tile-badge${tile.ready ? " live" : ""}`}>{tile.ready ? "Prêt" : "Bientôt"}</span>
              </div>
              <span className="muted">{tile.desc}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Commandes téléphone</h2>
          <span className="muted">Actions envoyées au téléphone connecté</span>
        </div>
        <div className="actions-row">
          {PHONE_COMMANDS.map((c) => (
            <button
              key={c.id}
              className="btn"
              onClick={() => void runPhoneCommand(c.id)}
              disabled={!window.kimobile || !device.connected}
            >
              {c.label}
            </button>
          ))}
        </div>
        {commandMsg && <p className="muted small" style={{ marginTop: 12 }}>{commandMsg}</p>}
        {!device.connected && pairing.paired && (
          <p className="muted small" style={{ marginTop: 12 }}>
            Téléphone hors ligne. Relancez l’application sur le téléphone puis utilisez « Reconnecter ».
          </p>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Télécharger l’APK Android</h2>
          <span className="muted small">GitHub Releases</span>
        </div>
        <div style={{ display: "flex", gap: 20, alignItems: "center", flexWrap: "wrap" }}>
          {apkQr ? (
            <img src={apkQr} alt="QR code de téléchargement APK" width={168} height={168} className="qr" />
          ) : (
            <div className="empty-state" style={{ width: 168, height: 168, display: "grid", placeItems: "center" }}>QR…</div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 8, maxWidth: 520 }}>
            <p className="muted" style={{ lineHeight: 1.6 }}>
              Scannez ce QR code avec le téléphone pour ouvrir la page de téléchargement de l’APK.
            </p>
            <p className="muted small" style={{ wordBreak: "break-all" }}>{APK_URL}</p>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Activité récente</h2>
          <span className="muted">{notifications.length > 0 ? `${Math.min(3, notifications.length)} dernière(s)` : ""}</span>
        </div>
        {notifications.length > 0 ? (
          <ul className="notif-list">
            {notifications.slice(0, 3).map((n, i) => (
              <li key={`${n.timestamp_ms}-${i}`} className="notif">
                <strong>{n.app}</strong>
                <span className="muted">{n.body || n.title || "Notification"}</span>
              </li>
            ))}
          </ul>
        ) : pairing.paired ? (
          <div className="empty-state">Aucune notification reçue pour le moment. Les notifications autorisées apparaîtront ici.</div>
        ) : (
          <div className="empty-state">Aucune activité. Appairez un téléphone pour commencer.</div>
        )}
      </section>

      {dialogOpen && <PairingDialog onClose={() => setDialogOpen(false)} />}
    </div>
  );
}
