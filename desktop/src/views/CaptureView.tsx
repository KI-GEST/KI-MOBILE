import { useEffect, useState } from "react";
import { useDeviceState } from "../hooks/useDeviceState";

export function CaptureView() {
  const device = useDeviceState();
  const [result, setResult] = useState<CaptureResultView | null>(null);

  useEffect(() => {
    const api = window.kimobile?.data;
    if (!api) return;
    let active = true;
    api.capture().then((v) => active && setResult(v));
    const off = api.onCapture((v) => active && setResult(v));
    return () => { active = false; off(); };
  }, []);

  return (
    <div className="files-page">
      <section className="card">
        <div className="card-head">
          <h2>Capture</h2>
          <button className="btn" onClick={() => void window.kimobile?.data.requestCapture()} disabled={!window.kimobile || !device.connected}>
            Demander une capture
          </button>
        </div>
        <p className="muted">Capture d’écran non disponible sur cet appareil pour le moment : la capture via le protocole PC↔APK nécessite l’implémentation Android (MediaProjection).</p>
        {result?.error && <p className="error small">{result.error}</p>}
        {result?.ok && result.data && result.mime ? (
          <img src={`data:${result.mime};base64,${result.data}`} alt="Capture téléphone" style={{ maxWidth: "100%", borderRadius: 12, border: "1px solid #1e293b" }} />
        ) : null}
        {!result && <p className="muted">Aucune capture reçue.</p>}
      </section>
    </div>
  );
}
