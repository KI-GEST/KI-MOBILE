import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDeviceState } from "../hooks/useDeviceState";

const FMT = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${bytes} o`;
}

interface FullPhoto {
  id: string;
  mime: string;
  data: string;
}

export function PhotosView() {
  const device = useDeviceState();
  const [items, setItems] = useState<PhotoInfoView[]>([]);
  const [full, setFull] = useState<FullPhoto | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requested = useRef(false);
  const deleteWaiter = useRef<{ id: string; resolve: (r: PhotoDeleteResultView) => void } | null>(null);

  useEffect(() => {
    const api = window.kimobile?.data;
    if (!api) return;
    let active = true;
    api.photos().then((v) => active && setItems(v));
    const off = api.onPhotos((v) => active && setItems(v));
    const offDel = api.onPhotosDeleteResult((r) => {
      const waiter = deleteWaiter.current;
      if (waiter && waiter.id === r.id) {
        deleteWaiter.current = null;
        waiter.resolve(r);
      }
    });
    return () => { active = false; off(); offDel(); };
  }, []);

  useEffect(() => {
    if (device.connected && !requested.current) {
      requested.current = true;
      void window.kimobile?.data.requestPhotos();
    }
    if (!device.connected) requested.current = false;
  }, [device.connected]);

  async function open(p: PhotoInfoView) {
    if (!p.id) return;
    setError(null);
    setLoading(true);
    setFull(null);
    try {
      const data = await window.kimobile?.data.photo(p.id);
      if (data) setFull(data);
      else setError("Photo non reçue du téléphone.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Impossible de charger la photo.");
    } finally {
      setLoading(false);
    }
  }

  async function download() {
    if (!full) return;
    setBusy(true);
    setError(null);
    try {
      const item = items.find((i) => i.id === full.id);
      const ok = await window.kimobile?.data.savePhoto(full.id, item?.name || "");
      if (!ok) setError("Enregistrement annulé.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Enregistrement impossible.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!full) return;
    if (!window.confirm("Supprimer définitivement cette photo du téléphone ?")) return;
    const id = full.id;
    setBusy(true);
    setError(null);
    try {
      const sent = await window.kimobile?.data.deletePhoto(id);
      if (!sent) { setError("Téléphone non connecté."); return; }
      const result = await new Promise<PhotoDeleteResultView>((resolve) => {
        deleteWaiter.current = { id, resolve };
        setTimeout(() => {
          if (deleteWaiter.current?.id === id) {
            deleteWaiter.current = null;
            resolve({ id, ok: false, error: "Le téléphone n’a pas confirmé la suppression (confirmez la demande Android sur le téléphone)." });
          }
        }, 15000);
      });
      if (result.ok) {
        setFull(null);
      } else {
        setError(result.error ?? "Suppression impossible.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Suppression impossible.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="files-page">
      <section className="card">
        <div className="card-head">
          <h2>Photos</h2>
          <button className="btn" onClick={() => void window.kimobile?.data.requestPhotos()} disabled={!window.kimobile || !device.connected}>
            Actualiser
          </button>
        </div>
        <p className="muted">Photos du téléphone (miniatures). Clique sur une photo pour l’agrandir, la télécharger ou la supprimer.</p>
        {items.length === 0 ? (
          <p className="muted">Aucune photo reçue. Vérifie sur le téléphone l’autorisation Photos/Médias, puis clique « Actualiser ».</p>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 12 }}>
            {items.map((p) => (
              <div
                key={p.id}
                className="card"
                style={{ padding: 8, cursor: "pointer" }}
                onClick={() => void open(p)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === "Enter") void open(p); }}
              >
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

      {loading && createPortal(
        <div className="overlay">
          <div className="dialog">Chargement de la photo…</div>
        </div>,
        document.body,
      )}

      {full && createPortal(
        <div className="photo-overlay" onClick={() => setFull(null)} role="dialog" aria-modal="true" aria-label="Aperçu de la photo">
          <div className="dialog photo-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="card-head">
              <h3 style={{ margin: 0, wordBreak: "break-all" }}>
                {items.find((i) => i.id === full.id)?.name || "Photo"}
              </h3>
              <button className="btn" onClick={() => setFull(null)} aria-label="Fermer">✕</button>
            </div>
            <img
              className="photo-preview"
              src={`data:${full.mime};base64,${full.data}`}
              alt="Photo en taille réelle"
            />
            {error && <p className="muted" style={{ color: "#e05252" }}>{error}</p>}
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 12 }}>
              <button className="btn" onClick={() => setFull(null)} disabled={busy}>Fermer</button>
              <button className="btn" onClick={() => void remove()} disabled={busy}>Supprimer</button>
              <button className="btn primary" onClick={() => void download()} disabled={busy}>
                {busy ? "…" : "Télécharger"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
