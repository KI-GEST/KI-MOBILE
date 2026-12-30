import { useState } from "react";

const DEFAULT_PORT = 8765;

export function UsbView() {
  const [status, setStatus] = useState<AdbStatusView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function refresh() {
    if (!window.kimobile?.adb) return;
    setBusy(true);
    setMessage(null);
    try {
      setStatus(await window.kimobile.adb.status());
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function forward(serial: string) {
    if (!window.kimobile?.adb) return;
    setBusy(true);
    setMessage(null);
    try {
      const r = await window.kimobile.adb.forward(serial, DEFAULT_PORT, DEFAULT_PORT);
      setMessage(r.message);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function reverse(serial: string) {
    if (!window.kimobile?.adb) return;
    setBusy(true);
    setMessage(null);
    try {
      const r = await window.kimobile.adb.reverse(serial, DEFAULT_PORT, DEFAULT_PORT);
      setMessage(r.message);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="files-page">
      <section className="card">
        <div className="card-head">
          <h2>Connexion USB (ADB)</h2>
          <button className="btn" onClick={() => void refresh()} disabled={!window.kimobile || busy}>
            {busy ? "Recherche…" : "Détecter les appareils"}
          </button>
        </div>
        <p className="muted">
          Utilise ADB (Android Platform-Tools) si installé. Permet de créer une redirection de port USB
          (port {DEFAULT_PORT}) pour connecter le téléphone au PC sans dépendre du Wi-Fi. Le débogage USB
          doit être activé sur le téléphone.
        </p>

        {status?.error && <p className="error small">{status.error}</p>}
        {message && <p className="muted small">{message}</p>}

        {!status ? (
          <p className="muted">Aucune détection lancée.</p>
        ) : status.devices.length === 0 ? (
          <p className="muted">Aucun appareil ADB détecté.</p>
        ) : (
          <ul className="file-list">
            {status.devices.map((d) => (
              <li key={d.serial} className="file-row">
                <div>
                  <strong>{d.model ?? d.serial}</strong>
                  <div className="muted small">{d.serial} · état : {d.state}</div>
                </div>
                <div className="actions-row">
                  <button className="btn" onClick={() => void forward(d.serial)} disabled={busy || d.state !== "device"}>
                    Forward {DEFAULT_PORT}
                  </button>
                  <button className="btn" onClick={() => void reverse(d.serial)} disabled={busy || d.state !== "device"}>
                    Reverse {DEFAULT_PORT}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <div className="card-head"><h2>Mode d’emploi</h2></div>
        <ul className="muted small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
          <li><strong>Reverse</strong> : rend le serveur du PC (port {DEFAULT_PORT}) accessible depuis le téléphone en USB — utile pour l’appairage/connexion quand le Wi-Fi est indisponible.</li>
          <li><strong>Forward</strong> : rend un port du téléphone accessible sur le PC — utile pour des scénarios de débogage.</li>
          <li>Cette fonction ne remplace pas l’appairage sécurisé (QR code / jeton) ; elle fournit seulement le transport USB.</li>
        </ul>
      </section>
    </div>
  );
}
