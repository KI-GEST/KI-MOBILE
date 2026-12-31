import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { PairingDialog } from "../PairingDialog";
import { usePairingState } from "../hooks/usePairingState";
import { useDeviceState } from "../hooks/useDeviceState";
import { useNotifications } from "../hooks/useNotifications";
import { useAdbMirror } from "../hooks/useAdbMirror";
import { useAutoPair } from "../hooks/useAutoPair";
import { DeviceDashboard } from "./DeviceDashboard";

const APK_URL = "https://github.com/KI-GEST/KI-MOBILE/releases/latest";

const QUICK_ACCESS = [
  { label: "Miroir écran", desc: "Voir l’écran du téléphone et demander une capture.", ready: true },
  { label: "Notifications", desc: "Consulter les notifications reçues du téléphone.", ready: true },
  { label: "Messages", desc: "Lire et envoyer des SMS, affichés automatiquement dès la connexion.", ready: true },
  { label: "Fichiers", desc: "Transférer des fichiers entre le PC et Android.", ready: true },
  { label: "Contacts", desc: "Afficher les contacts après autorisation.", ready: true },
  { label: "WhatsApp/Telegram", desc: "Voir les messages reçus via notifications.", ready: true },
];

const PHONE_COMMANDS: { id: string; label: string }[] = [
  { id: "ring", label: "Faire sonner" },
  { id: "stop_ring", label: "Arrêter la sonnerie" },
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
  const autoPair = useAutoPair();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [commandMsg, setCommandMsg] = useState<string | null>(null);
  const [lockLocked, setLockLocked] = useState(false);
  const [lockBusy, setLockBusy] = useState(false);
  const [lockMsg, setLockMsg] = useState<string | null>(null);
  const lockTimer = useRef<number | null>(null);
  const [apkQr, setApkQr] = useState("");
  const [mirrorPin, setMirrorPin] = useState("");
  const [adbMsg, setAdbMsg] = useState<string | null>(null);
  const [adbDevices, setAdbDevices] = useState<AdbDeviceView[]>([]);
  const [mirrorSerial, setMirrorSerial] = useState<string | null>(null);
  const mirror = useAdbMirror(mirrorSerial, 700);

  useEffect(() => {
    void QRCode.toDataURL(APK_URL, { margin: 1, width: 168, errorCorrectionLevel: "M" }).then(setApkQr);
  }, []);

  // Vérifie ADB dès l'ouverture et régulièrement : le miroir démarre sans clic
  // dès qu'un téléphone apparaît (USB ou débogage sans fil).
  useEffect(() => {
    void refreshAdb();
    const timer = window.setInterval(() => void refreshAdb(), 3_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (pairing.paired) setDialogOpen(false);
  }, [pairing.paired]);

  // Résultats des commandes de verrouillage/déverrouillage envoyées au téléphone.
  useEffect(() => {
    const off = window.kimobile?.control.onPhoneResult((r) => {
      if (r.command !== "lock" && r.command !== "unlock") return;
      if (lockTimer.current !== null) {
        window.clearTimeout(lockTimer.current);
        lockTimer.current = null;
      }
      setLockBusy(false);
      if (r.ok) {
        setLockLocked(r.command === "lock");
        setLockMsg(r.command === "lock" ? "Téléphone verrouillé." : "Téléphone déverrouillé.");
      } else {
        setLockMsg(
          r.command === "lock"
            ? `Verrouillage impossible : ${r.error ?? "erreur du téléphone"}`
            : `Déverrouillage impossible : ${r.error ?? "erreur du téléphone"}`,
        );
      }
    });
    return () => {
      off?.();
      if (lockTimer.current !== null) window.clearTimeout(lockTimer.current);
    };
  }, []);

  async function refreshAdb() {
    const status = await window.kimobile?.adb.status();
    if (!status) return;
    const devices = (status.devices ?? []).filter((d) => d.state === "device");
    setAdbDevices(devices);
    setMirrorSerial((prev) =>
      devices.length === 0 ? null : devices.some((d) => d.serial === prev) ? prev : devices[0].serial,
    );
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

  // Bascule verrouiller/déverrouiller le téléphone via le protocole PC ↔ APK.
  // L'état réel est confirmé par phone_command_result ; la bascule ne change qu'au succès.
  async function toggleLock() {
    if (lockBusy) return;
    const action = lockLocked ? "unlock" : "lock";
    setLockBusy(true);
    setLockMsg(null);
    try {
      const r = await window.kimobile?.control.phone(action);
      if (!r?.ok) {
        setLockBusy(false);
        setLockMsg(`Commande non envoyée : ${r?.error ?? "téléphone indisponible"}`);
        return;
      }
      // Sécurité : si le téléphone ne renvoie pas de résultat (ancienne version),
      // on réactive le bouton après 10 s sans modifier l'état affiché.
      if (lockTimer.current !== null) window.clearTimeout(lockTimer.current);
      lockTimer.current = window.setTimeout(() => {
        lockTimer.current = null;
        setLockBusy(false);
        setLockMsg("Aucune confirmation du téléphone (version APK peut-être ancienne).");
      }, 10_000);
    } catch (e) {
      setLockBusy(false);
      setLockMsg(e instanceof Error ? e.message : "Commande impossible");
    }
  }

  const connected = pairing.paired && device.connected;
  const lastPaired = pairing.pairedAt ? new Date(pairing.pairedAt).toLocaleString("fr-FR") : null;
  const liveFrame = mirror.frame?.ok && mirror.frame.data && mirror.frame.mime
    ? `data:${mirror.frame.mime};base64,${mirror.frame.data}`
    : null;

  return (
    <div className="home">
      <section className="card hero">
        <div className="hero-left">
          <h1>KI-MOBILE</h1>
          <p className="muted">
            Pilotez votre téléphone Android depuis Windows. Connexion locale sécurisée, appairage par QR code.
          </p>
          <div className="hero-pills">
            <span className={`status-pill ${connected ? "ok" : "off"}`}>
              <span className="dot" />
              {connected ? "Téléphone connecté" : pairing.paired ? "Appairé · hors ligne" : "Aucun téléphone"}
            </span>
            <span className={`status-pill ${liveFrame ? "ok" : "off"}`}>
              <span className="dot" />
              {liveFrame ? "Miroir direct actif" : mirrorSerial ? "Miroir : capture en cours…" : "Miroir en attente d’ADB"}
            </span>
            <button
              type="button"
              className={`lock-pill${lockLocked ? " locked" : ""}`}
              onClick={() => void toggleLock()}
              disabled={!window.kimobile || !device.connected || lockBusy}
              title={lockLocked ? "Déverrouiller le téléphone" : "Verrouiller le téléphone à distance"}
              aria-pressed={lockLocked}
            >
              {lockLocked ? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 7.9-1" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
              )}
              {lockBusy ? "Patientez…" : lockLocked ? "Déverrouiller" : "Verrouiller"}
            </button>
          </div>
          {lockMsg && (
            <p className="muted small lock-msg" role="status" style={{ color: lockMsg.startsWith("Téléphone") ? "var(--ok)" : undefined }}>
              {lockMsg}
            </p>
          )}
        </div>

        <button
          className="hero-mirror"
          onClick={() => onNavigate("Miroir écran")}
          title="Ouvrir le miroir de l’écran"
          aria-label="Miroir en direct de l’écran du téléphone — ouvrir"
        >
          <div className="hero-phone">
            <span className="hero-phone-notch" />
            {liveFrame ? (
              <img src={liveFrame} alt="Écran du téléphone en direct" />
            ) : (
              <div className="hero-phone-empty">
                <svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <rect x="6" y="2" width="12" height="20" rx="2.5" />
                  <path d="M10 18.5h4" />
                </svg>
                <span className="muted small">
                  {mirrorSerial ? (mirror.error ?? "Capture en cours…") : "Aucun appareil ADB"}
                </span>
              </div>
            )}
          </div>
          <span className="hero-mirror-label">Miroir en direct · ouvrir</span>
        </button>
      </section>

      {!connected && (
        <section className={`card compact-mirror auto-pair${autoPair.phoneDetected ? " detected" : ""}`}>
          <div className="card-head">
            <div>
              <h3>Détection automatique APK ↔ PC</h3>
              <p className="muted small">{autoPair.message}</p>
            </div>
            <div className="actions-row">
              <button className="btn" onClick={() => void window.kimobile?.pairing.autoCheck()}>Vérifier</button>
              <button className="btn primary" onClick={() => setDialogOpen(true)}>Scanner le QR</button>
            </div>
          </div>
        </section>
      )}

      {!mirrorSerial && (
        <section className="card compact-mirror">
          <div className="card-head">
            <div>
              <h3>Miroir de l’écran (automatique)</h3>
              <p className="muted small">
                Branchez le téléphone en USB (débogage activé) ou utilisez le débogage sans fil : l’image apparaîtra en haut à droite dès détection.
              </p>
            </div>
            <button className="btn" onClick={() => onNavigate("Miroir écran")}>Configuration ADB</button>
          </div>
          {pairing.ip_address ? (
            <p className="muted small">IP du téléphone détectée : {pairing.ip_address} (port ADB par défaut : 5555)</p>
          ) : null}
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
        </section>
      )}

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
