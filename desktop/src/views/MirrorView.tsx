import { useEffect, useState } from "react";
import { useDeviceState } from "../hooks/useDeviceState";
import { useAdbMirror } from "../hooks/useAdbMirror";

/** Vue miroir : affichage en direct via ADB (USB) ou capture réseau ponctuelle. */
export function MirrorView() {
  const device = useDeviceState();
  const s = device.status;
  const [manualCapture, setManualCapture] = useState<CaptureResultView | null>(null);
  const [adbDevices, setAdbDevices] = useState<AdbDeviceView[]>([]);
  const [selectedSerial, setSelectedSerial] = useState("");
  const [live, setLive] = useState(false);
  const [adbAddress, setAdbAddress] = useState("");
  const [adbPairAddress, setAdbPairAddress] = useState("");
  const [adbPairCode, setAdbPairCode] = useState("");
  const [adbMsg, setAdbMsg] = useState<string | null>(null);
  // Miroir direct : capture en continu via le hook partagé (poll adb screencap).
  const mirror = useAdbMirror(live ? selectedSerial : null);
  const capture = live ? mirror.frame : manualCapture;

  useEffect(() => {
    const api = window.kimobile?.data;
    if (!api) return;
    let active = true;
    api.capture().then((v) => active && setManualCapture(v));
    const off = api.onCapture((v) => active && setManualCapture(v));
    return () => {
      active = false;
      off();
    };
  }, []);

  useEffect(() => {
    void refreshAdb();
    const timer = window.setInterval(() => void refreshAdb(), 3_000);
    return () => window.clearInterval(timer);
  }, []);

  // Dès qu'un appareil ADB est détecté, le direct démarre automatiquement.
  useEffect(() => {
    if (selectedSerial) setLive(true);
  }, [selectedSerial]);

  async function refreshAdb() {
    const status = await window.kimobile?.adb.status();
    const devices = (status?.devices ?? []).filter((d) => d.state === "device");
    setAdbDevices(devices);
    setSelectedSerial((prev) => (prev && devices.some((d) => d.serial === prev) ? prev : devices[0]?.serial ?? ""));
  }

  async function connectAdbWifi() {
    const addr = adbAddress.trim();
    if (!addr) return;
    const r = await window.kimobile?.adb.connect(addr);
    setAdbMsg(r?.message ?? "Connexion demandée");
    await refreshAdb();
  }

  async function pairAdbWifi() {
    const addr = adbPairAddress.trim();
    const code = adbPairCode.trim();
    if (!addr || !code) return;
    const r = await window.kimobile?.adb.pair(addr, code);
    setAdbMsg(r?.message ?? "Association demandée");
    await refreshAdb();
  }

  const canLive = Boolean(selectedSerial && window.kimobile?.adb.screencap);

  return (
    <div className="mirror-layout">
      <div className="mirror-main">
        <section className="card mirror">
          <div className="card-head">
            <div>
              <h2>Miroir de l’écran</h2>
              <p className="muted small">
                Mode direct USB (ADB) : affiche l’écran réel du téléphone, y compris quand vous changez d’application.
              </p>
            </div>
            <span className={`status-pill ${live ? "ok" : "off"}`}>
              <span className="dot" /> {live ? "Direct actif" : "Direct arrêté"}
            </span>
          </div>

          {capture?.ok && capture.data && capture.mime ? (
            <div className="mirror-placeholder" style={{ padding: 10, minHeight: 360 }}>
              <img
                src={`data:${capture.mime};base64,${capture.data}`}
                alt="Écran du téléphone"
                style={{ maxWidth: "100%", maxHeight: 560, borderRadius: 12, objectFit: "contain" }}
              />
            </div>
          ) : (
            <div className="mirror-placeholder" aria-label="Miroir d'écran">
              <p className="mirror-placeholder-title">Aucun affichage</p>
              <p className="muted">
                Branche le téléphone en USB (débogage USB activé), sélectionne-le, puis clique sur « Démarrer le direct ».
                L’écran affiché sera celui du téléphone, même si tu ouvres une autre application.
              </p>
              {capture?.error && <p className="error small">{capture.error}</p>}
            </div>
          )}

          <div className="toolbar">
            <select
              className="select-input"
              style={{ maxWidth: 320 }}
              value={selectedSerial}
              onChange={(e) => setSelectedSerial(e.target.value)}
              aria-label="Appareil ADB"
            >
              <option value="">Aucun appareil ADB</option>
              {adbDevices.map((d) => (
                <option key={d.serial} value={d.serial}>
                  {d.model ?? d.serial} ({d.serial})
                </option>
              ))}
            </select>
            <button className="btn" onClick={() => void refreshAdb()}>Actualiser ADB</button>
            <button className="btn" onClick={async () => { if (!selectedSerial) return; const r = await window.kimobile?.adb.openWirelessDebugging(selectedSerial); setAdbMsg(r?.message ?? null); }} disabled={!selectedSerial}>Ouvrir débogage sans fil (téléphone)</button>
            <button
              className="btn primary"
              onClick={() => setLive((v) => !v)}
              disabled={!canLive}
            >
              {live ? "Arrêter le direct" : "Démarrer le direct"}
            </button>
            <button
              className="btn"
              onClick={() => void window.kimobile?.data.requestCapture()}
              disabled={!window.kimobile || !device.connected}
              title="Capture via la connexion réseau (si supportée)"
            >
              Capture réseau
            </button>
            <span className="muted right">{device.connected ? "Réseau connecté" : "Réseau hors ligne"}</span>
          </div>

          <div className="toolbar" style={{ marginTop: 0 }}>
            <input className="sms-input" style={{ maxWidth: 280 }} value={adbAddress} onChange={(e) => setAdbAddress(e.target.value)} placeholder="IP:port (connexion, ex. 192.168.x.x:5555)" aria-label="Adresse ADB Wi-Fi" />
            <button className="btn" onClick={() => void connectAdbWifi()} disabled={!adbAddress.trim()}>Connecter ADB</button>
          </div>
          <div className="toolbar" style={{ marginTop: 0 }}>
            <input className="sms-input" style={{ maxWidth: 260 }} value={adbPairAddress} onChange={(e) => setAdbPairAddress(e.target.value)} placeholder="IP:port (association)" aria-label="Adresse association ADB" />
            <input className="sms-input" style={{ maxWidth: 160 }} value={adbPairCode} onChange={(e) => setAdbPairCode(e.target.value)} placeholder="Code 6 chiffres" aria-label="Code association ADB" />
            <button className="btn" onClick={() => void pairAdbWifi()} disabled={!adbPairAddress.trim() || !adbPairCode.trim()}>Associer (pair)</button>
            {adbMsg && <span className="muted small">{adbMsg}</span>}
          </div>

          {mirror.error && <p className="error small" style={{ marginTop: 10 }}>{mirror.error}</p>}
          {!adbDevices.length && (
            <p className="muted small" style={{ marginTop: 10 }}>
              Aucun appareil ADB détecté. Pour le direct, connecte le téléphone en USB et active le débogage USB.
            </p>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Contrôle</h2>
            <span className="muted">Clavier/souris temps réel non implémenté</span>
          </div>
          <p className="muted">
            L’affichage en direct USB montre l’écran réel du téléphone. Le contrôle clavier/souris à distance demande
            une intégration supplémentaire (ADB input / canal de contrôle) et n’est pas encore activé.
          </p>
        </section>
      </div>

      <aside className="panel">
        <h2 className="section-title">État téléphone</h2>
        <div className="device">
          <div className="kv"><span>État</span><strong className={device.connected ? "ok-text" : "muted"}>{device.connected ? "Connecté" : "Hors ligne"}</strong></div>
          <div className="kv"><span>Batterie</span><strong>{s ? `${s.battery_percent} %` : "—"}</strong></div>
          <div className="kv"><span>Wi-Fi</span><strong>{s ? (s.wifi_connected ? "Connecté" : "Déconnecté") : "—"}</strong></div>
          <div className="kv"><span>Bluetooth</span><strong>{s ? (s.bluetooth_enabled ? "Activé" : "Désactivé") : "—"}</strong></div>
          <div className="kv"><span>Mode miroir</span><strong>{live ? "USB direct" : "Arrêté"}</strong></div>
        </div>

        <h2 className="section-title" style={{ marginTop: 16 }}>Aide</h2>
        <p className="muted small" style={{ lineHeight: 1.6 }}>
          Le mode direct utilise <code>adb screencap</code>. Il fonctionne en USB, ou en Wi-Fi si le téléphone est connecté
          via <code>adb connect IP:5555</code> (débogage sans fil). Il montre l’écran réel, même si tu changes d’application.
          Le flux réseau KI-MOBILE (sans ADB) n’est pas encore implémenté.
        </p>
      </aside>
    </div>
  );
}
