import { useEffect, useRef, useState } from "react";
import { useDeviceState } from "../hooks/useDeviceState";

const FMT = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${bytes} o`;
}

export function PhotosView() {
  const device = useDeviceState();
  const [items, setItems] = useState<PhotoInfoView[]>([]);
  const requested = useRef(false);

  useEffect(() => {
    const api = window.kimobile?.data;
    if (!api) return;
    let active = true;
    api.photos().then((v) => active && setItems(v));
    const off = api.onPhotos((v) => active && setItems(v));
    return () => { active = false; off(); };
  }, []);

  useEffect(() => {
    if (device.connected && !requested.current) {
      requested.current = true;
      void window.kimobile?.data.requestPhotos();
    }
    if (!device.connected) requested.current = false;
  }, [device.connected]);

  return (
    <div className="files-page">
      <section className="card">
        <div className="card-head">
          <h2>Photos</h2>
          <button className="btn" onClick={() => void window.kimobile?.data.requestPhotos()} disabled={!window.kimobile || !device.connected}>
            Actualiser
          </button>
        </div>
        <p className="muted">Photos du téléphone (miniatures). Affichage automatique quand le téléphone est connecté.</p>
        {items.length === 0 ? (
          <p className="muted">Aucune photo reçue. Vérifie sur le téléphone l’autorisation Photos/Médias, puis clique « Actualiser ».</p>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 12 }}>
            {items.map((p) => (
              <div key={p.id} className="card" style={{ padding: 8 }}>
                {p.thumb ? (
                  <img src={`data:image/jpeg;base64,${p.thumb}`} alt={p.name || "Photo"} style={{ width: "100%", height: 140, objectFit: "cover", borderRadius: 10, display: "block" }} />
                ) : (
                  <div className="empty-state" style={{ height: 140, display: "grid", placeItems: "center" }}>Aperçu indisponible</div>
                )}
                <div style={{ marginTop: 8 }}>
                  <div className="small" style={{ fontWeight: 600, wordBreak: "break-word" }}>{p.name || "(sans nom)"}</div>
                  <div className="muted small">{p.date_ms ? FMT.format(new Date(p.date_ms)) : ""}{p.size ? ` · ${formatSize(p.size)}` : ""}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
