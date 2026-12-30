import { useState } from "react";
import { useDeviceState } from "../hooks/useDeviceState";
import { useFiles } from "../hooks/useFiles";

const TIME = new Intl.DateTimeFormat("fr-FR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${bytes} o`;
}

function fileBadge(name: string): string {
  const ext = name.includes(".") ? name.split(".").pop()?.toLowerCase() ?? "" : "";
  return (ext || "FILE").slice(0, 4).toUpperCase();
}

export function FilesView() {
  const { state, sendPicked, sendPath, respond, cancel, openFolder, error } = useFiles();
  const device = useDeviceState();
  const [notice, setNotice] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);

  async function onSend() {
    const result = await sendPicked();
    if (result) setNotice(result);
  }

  async function onDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDrag(false);
    if (!device.connected) return;
    const file = e.dataTransfer.files[0] as (File & { path?: string }) | undefined;
    const filePath = file?.path;
    if (!filePath) return;
    const result = await sendPath(filePath);
    if (result) setNotice(result);
  }

  return (
    <div className="files-page">
      <section className="card">
        <div className="card-head">
          <div>
            <h2>Transfert de fichiers</h2>
            <p className="muted small">PC ↔ Android · session chiffrée · vérification SHA-256</p>
          </div>
          <span className={`status-pill ${device.connected ? "ok" : "off"}`}>
            <span className="dot" />
            {device.connected ? "Téléphone connecté" : "Téléphone hors ligne"}
          </span>
        </div>

        <p className="muted">
          Envoyez un fichier au téléphone ou acceptez une réception entrante. Taille maximale : 25 Mo.
          Les fichiers reçus sont enregistrés dans <strong>Téléchargements/KI-MOBILE</strong>.
        </p>

        <div
          className={`drop-zone${drag ? " drag" : ""}${device.connected ? "" : " disabled"}`}
          onDragOver={(e) => {
            e.preventDefault();
            if (device.connected) setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => void onDrop(e)}
        >
          <p className="drop-zone-title">Déposer un fichier</p>
          <p className="muted">Glissez-déposez un fichier ici, ou utilisez le sélecteur. Le téléphone doit être connecté.</p>
          <div className="actions-row">
            <button className="btn primary" onClick={() => void onSend()} disabled={!window.kimobile || !device.connected}>
              Choisir un fichier…
            </button>
            <button className="btn" onClick={openFolder} disabled={!window.kimobile}>
              Ouvrir le dossier reçu
            </button>
          </div>
        </div>

        {notice && <p className="ok-text small" style={{ marginTop: 10 }}>{notice}</p>}
        {error && <p className="error small" style={{ marginTop: 10 }}>{error}</p>}
      </section>

      {state.offers.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2>Demandes entrantes</h2>
            <span className="muted">{state.offers.length} en attente</span>
          </div>
          <ul className="file-list">
            {state.offers.map((offer) => (
              <li key={offer.id} className="file-row">
                <div className="file-main">
                  <div className="file-icon" aria-hidden="true">{fileBadge(offer.name)}</div>
                  <div className="file-meta">
                    <strong className="file-name">{offer.name}</strong>
                    <div className="muted small">
                      {formatSize(offer.size)} · SHA-256 {offer.sha256.slice(0, 12)}…
                    </div>
                  </div>
                </div>
                <div className="actions-row">
                  <button className="btn primary" onClick={() => respond(offer.id, true)}>Accepter</button>
                  <button className="btn" onClick={() => respond(offer.id, false)}>Refuser</button>
                  <button className="btn" onClick={() => cancel(offer.id)}>Annuler</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {state.progress.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2>Transferts en cours</h2>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {state.progress.map((p) => {
              const pct = Math.min(100, Math.round((p.received / p.total) * 100));
              return (
                <div key={p.id} className="file-progress">
                  <div className="card-head" style={{ marginBottom: 0 }}>
                    <span className="small" style={{ color: "#d7e3f2", fontWeight: 600 }}>
                      {p.direction === "in" ? "Réception" : "Envoi"}
                    </span>
                    <span className="muted small right">{formatSize(p.received)} / {formatSize(p.total)} · {pct}%</span>
                  </div>
                  <div className="progress-track" aria-label={`Progression ${pct}%`}>
                    <div className="progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Historique</h2>
          <span className="muted">{state.history.length > 0 ? `${state.history.length} élément(s)` : ""}</span>
        </div>
        {state.history.length === 0 ? (
          <div className="empty-state">Aucun transfert pour le moment. Les envois et réceptions apparaîtront ici.</div>
        ) : (
          <ul className="file-list">
            {state.history.map((f) => (
              <li key={`${f.id}-${f.timestamp_ms}`} className="file-row">
                <div className="file-main">
                  <div className="file-icon" aria-hidden="true">{fileBadge(f.name)}</div>
                  <div className="file-meta">
                    <strong className="file-name">{f.name}</strong>
                    <div className="muted small">
                      {f.direction === "in" ? "Téléphone → PC" : "PC → Téléphone"} · {formatSize(f.size)} · {TIME.format(new Date(f.timestamp_ms))}
                      {f.error ? <span className="error"> · {f.error}</span> : null}
                    </div>
                    {f.path && <div className="muted small file-path">{f.path}</div>}
                  </div>
                </div>
                <span className={`tile-badge${f.error ? "" : " live"}`}>{f.error ? "Échec" : "Terminé"}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
