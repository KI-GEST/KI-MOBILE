import { useEffect, useRef, useState } from "react";
import { useDeviceState } from "../hooks/useDeviceState";
import { useAdbMirror } from "../hooks/useAdbMirror";

/** Vue miroir : affichage en direct via ADB (USB/Wi-Fi) + contrôle (tap, touches, apps). */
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
  const [text, setText] = useState("");
  const [pkg, setPkg] = useState("");
  const [apps, setApps] = useState<string[]>([]);
  const [screen, setScreen] = useState<{ width: number; height: number } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const drag = useRef<{ x: number; y: number; t: number } | null>(null);

  // Miroir direct : capture en continu via le hook partagé (poll adb screencap).
  const mirror = useAdbMirror(live ? selectedSerial : null);
  const capture = live ? mirror.frame : manualCapture;

  useEffect(() => {
    const api = window.kimobile?.data;
    if (!api) return;
    let active = true;
    api.capture().then((v) => active && setManualCapture(v));
    const off = api.onCapture((v) => active && setManualCapture(v));
    return () => { active = false; off(); };
  }, []);

  useEffect(() => {
    void refreshAdb();
    const timer = window.setInterval(() => void refreshAdb(), 3_000);
    return () => window.clearInterval(timer);
  }, []);

  // Dès qu'un appareil ADB est détecté, le direct démarre automatiquement.
  useEffect(() => { if (selectedSerial) setLive(true); }, [selectedSerial]);

  useEffect(() => {
    if (!selectedSerial || !window.kimobile?.adb.screenSize) return;
    void window.kimobile.adb.screenSize(selectedSerial).then((r) => {
      if (r.ok && r.width && r.height) setScreen({ width: r.width, height: r.height });
    });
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

  function mapPoint(clientX: number, clientY: number): { x: number; y: number } | null {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const naturalW = img.naturalWidth || rect.width;
    const naturalH = img.naturalHeight || rect.height;
    // object-fit: contain => letterbox
    const scale = Math.min(rect.width / naturalW, rect.height / naturalH);
    const drawW = naturalW * scale;
    const drawH = naturalH * scale;
    const offX = rect.left + (rect.width - drawW) / 2;
    const offY = rect.top + (rect.height - drawH) / 2;
    const xIn = clientX - offX;
    const yIn = clientY - offY;
    if (xIn < 0 || yIn < 0 || xIn > drawW || yIn > drawH) return null;
    const targetW = screen?.width ?? naturalW;
    const targetH = screen?.height ?? naturalH;
    return { x: (xIn / drawW) * targetW, y: (yIn / drawH) * targetH };
  }

  async function onImageDown(e: React.PointerEvent<HTMLImageElement>) {
    if (!selectedSerial) return;
    const p = mapPoint(e.clientX, e.clientY);
    if (!p) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = { x: p.x, y: p.y, t: Date.now() };
  }

  async function onImageUp(e: React.PointerEvent<HTMLImageElement>) {
    const start = drag.current;
    drag.current = null;
    if (!start || !selectedSerial) return;
    const end = mapPoint(e.clientX, e.clientY) ?? start;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dist = Math.hypot(dx, dy);
    const dt = Math.max(50, Date.now() - start.t);
    if (dist < 12) {
      const r = await window.kimobile?.adb.tap(selectedSerial, start.x, start.y);
      if (r && !r.ok) setAdbMsg(r.message);
    } else {
      const r = await window.kimobile?.adb.swipe(selectedSerial, start.x, start.y, end.x, end.y, dt);
      if (r && !r.ok) setAdbMsg(r.message);
    }
  }

  async function sendKey(key: string) {
    if (!selectedSerial) return;
    const r = await window.kimobile?.adb.key(selectedSerial, key);
    if (r && !r.ok) setAdbMsg(r.message);
  }

  async function sendText() {
    if (!selectedSerial || !text.trim()) return;
    const r = await window.kimobile?.adb.text(selectedSerial, text);
    if (r?.ok) setText(""); else setAdbMsg(r?.message ?? "Échec");
  }

  async function launchApp() {
    if (!selectedSerial || !pkg.trim()) return;
    const r = await window.kimobile?.adb.startApp(selectedSerial, pkg.trim());
    setAdbMsg(r?.message ?? null);
  }

  async function stopApp() {
    if (!selectedSerial || !pkg.trim()) return;
    const r = await window.kimobile?.adb.forceStop(selectedSerial, pkg.trim());
    setAdbMsg(r?.message ?? null);
  }

  async function loadApps() {
    if (!selectedSerial) return;
    const r = await window.kimobile?.adb.listApps(selectedSerial);
    if (r?.ok && r.packages) setApps(r.packages);
    else setAdbMsg(r?.error ?? "Impossible de lister les applications");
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
                Direct USB/Wi-Fi (ADB) : affichage réel + contrôle (clic = toucher, glisser = swipe).
              </p>
            </div>
            <span className={`status-pill ${live ? "ok" : "off"}`}>
              <span className="dot" /> {live ? "Direct actif" : "Direct arrêté"}
            </span>
          </div>

          {capture?.ok && capture.data && capture.mime ? (
            <div className="mirror-placeholder" style={{ padding: 10, minHeight: 360 }}>
              <img
                ref={imgRef}
                src={`data:${capture.mime};base64,${capture.data}`}
                alt="Écran du téléphone"
                style={{ maxWidth: "100%", maxHeight: 560, borderRadius: 12, objectFit: "contain", cursor: selectedSerial ? "pointer" : "default", touchAction: "none" }}
                onPointerDown={onImageDown}
                onPointerUp={onImageUp}
                draggable={false}
              />
            </div>
          ) : (
            <div className="mirror-placeholder" aria-label="Miroir d'écran">
              <p className="mirror-placeholder-title">Aucun affichage</p>
              <p className="muted">
                Branche le téléphone en USB (débogage USB activé), ou connecte-le en Wi-Fi ADB, puis démarre le direct.
                L’écran affiché sera celui du téléphone, même si tu ouvres une autre application.
              </p>
              {capture?.error && <p className="error small">{capture.error}</p>}
            </div>
          )}

          <div className="toolbar">
            <select className="select-input" style={{ maxWidth: 320 }} value={selectedSerial} onChange={(e) => setSelectedSerial(e.target.value)} aria-label="Appareil ADB">
              <option value="">Aucun appareil ADB</option>
              {adbDevices.map((d) => (<option key={d.serial} value={d.serial}>{d.model ?? d.serial} ({d.serial})</option>))}
            </select>
            <button className="btn" onClick={() => void refreshAdb()}>Actualiser ADB</button>
            <button className="btn" onClick={async () => { if (!selectedSerial) return; const r = await window.kimobile?.adb.openWirelessDebugging(selectedSerial); setAdbMsg(r?.message ?? null); }} disabled={!selectedSerial}>Débogage sans fil</button>
            <button className="btn primary" onClick={() => setLive((v) => !v)} disabled={!canLive}>{live ? "Arrêter le direct" : "Démarrer le direct"}</button>
            <button className="btn" onClick={() => void window.kimobile?.data.requestCapture()} disabled={!window.kimobile || !device.connected} title="Capture via la connexion réseau (si supportée)">Capture réseau</button>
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
              Aucun appareil ADB détecté. Connecte le téléphone en USB ou en Wi-Fi ADB (débogage sans fil).
            </p>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Contrôle du téléphone</h2>
            <span className="muted">USB / Wi-Fi ADB</span>
          </div>
          <p className="muted small" style={{ marginBottom: 10 }}>
            Cliquez sur l’écran ci-dessus pour toucher, glissez pour faire un swipe. Fonctionne via ADB (USB ou Wi-Fi).
          </p>
          <div className="actions-row">
            <button className="btn" onClick={() => void sendKey("KEYCODE_BACK")} disabled={!selectedSerial}>Retour</button>
            <button className="btn" onClick={() => void sendKey("KEYCODE_HOME")} disabled={!selectedSerial}>Accueil</button>
            <button className="btn" onClick={() => void sendKey("KEYCODE_APP_SWITCH")} disabled={!selectedSerial}>Récents</button>
            <button className="btn" onClick={() => void sendKey("KEYCODE_POWER")} disabled={!selectedSerial}>Power</button>
            <button className="btn" onClick={() => void sendKey("KEYCODE_VOLUME_UP")} disabled={!selectedSerial}>Vol +</button>
            <button className="btn" onClick={() => void sendKey("KEYCODE_VOLUME_DOWN")} disabled={!selectedSerial}>Vol -</button>
            <button className="btn" onClick={() => void sendKey("KEYCODE_ENTER")} disabled={!selectedSerial}>Entrée</button>
          </div>
          <div className="toolbar" style={{ marginTop: 12 }}>
            <input className="sms-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Texte à envoyer (ASCII)" aria-label="Texte à envoyer au téléphone" />
            <button className="btn" onClick={() => void sendText()} disabled={!selectedSerial || !text.trim()}>Envoyer le texte</button>
          </div>
          <div className="toolbar">
            <input className="sms-input" style={{ maxWidth: 320 }} value={pkg} onChange={(e) => setPkg(e.target.value)} placeholder="Package (ex. com.whatsapp)" aria-label="Package application" list="adb-apps" />
            <datalist id="adb-apps">{apps.map((a) => <option key={a} value={a} />)}</datalist>
            <button className="btn" onClick={() => void loadApps()} disabled={!selectedSerial}>Lister apps</button>
            <button className="btn primary" onClick={() => void launchApp()} disabled={!selectedSerial || !pkg.trim()}>Ouvrir</button>
            <button className="btn danger" onClick={() => void stopApp()} disabled={!selectedSerial || !pkg.trim()}>Fermer</button>
          </div>
          <p className="muted small" style={{ marginTop: 10 }}>
            Le contrôle « total » dépend des permissions Android/ADB ; certaines écrans protégés (verrouillage sécurisé, banque) peuvent bloquer la saisie/capture.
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
          <div className="kv"><span>Mode miroir</span><strong>{live ? "USB/Wi-Fi direct" : "Arrêté"}</strong></div>
          <div className="kv"><span>Écran</span><strong>{screen ? `${screen.width}×${screen.height}` : "—"}</strong></div>
        </div>

        <h2 className="section-title" style={{ marginTop: 16 }}>Aide</h2>
        <p className="muted small" style={{ lineHeight: 1.6 }}>
          Le mode direct utilise <code>adb screencap</code> et le contrôle utilise <code>adb input</code> (USB ou Wi-Fi via <code>adb connect IP:5555</code> / appairage sans fil).
          Ouvrir/fermer une app utilise le nom de package Android.
        </p>
      </aside>
    </div>
  );
}
