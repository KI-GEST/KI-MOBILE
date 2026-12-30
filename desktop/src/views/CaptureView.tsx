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
        <p className="muted">Aucune donnée de démonstration. La capture d’écran téléphone nécessite l’implémentation Android (MediaProjection) ; le protocole est prêt.</p>
        {result?.error && <p className="error small">{result.error}</p>}
        {result?.ok && result.data && result.mime ? (
          <img src={`data:${result.mime};base64,${result.data}`} alt="Capture téléphone" style={{ maxWidth: "100%", borderRadius: 12, border: "1px solid #1e293b" }} />
        ) : (
          <p className="muted">Aucune capture reçue.</p>
        )}
      </section>
    </div>
  );
}
