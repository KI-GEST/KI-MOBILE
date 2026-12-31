import { useEffect, useMemo, useState } from "react";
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

/** Entrée d’un fichier/dossier listé sur le téléphone (via ADB `ls -R` ou le protocole PC↔APK). */
interface PhoneFileEntry {
  path: string;
  name: string;
  isDir: boolean;
  source: "adb" | "protocol";
}

/** Parse la sortie de `ls -R` (adb shell) en une liste plate d’entrées. */
function parseLsR(text: string): PhoneFileEntry[] {
  const entries: PhoneFileEntry[] = [];
  const dirPaths = new Set<string>();
  let currentDir: string | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\r$/, "");
    if (!line.trim()) continue;
    if (line.endsWith(":") && line.includes("/")) {
      currentDir = line.slice(0, -1);
      dirPaths.add(currentDir);
      continue;
    }
    const name = line.trim();
    if (!name) continue;
    const path = currentDir ? `${currentDir}/${name}` : name;
    entries.push({ path, name, isDir: false, source: "adb" });
  }
  for (const e of entries) e.isDir = dirPaths.has(e.path);
  return entries;
}

export function FilesView() {
  const { state, sendPicked, sendPath, respond, cancel, openFolder, error } = useFiles();
  const device = useDeviceState();
  const [notice, setNotice] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [adbDevices, setAdbDevices] = useState<AdbDeviceView[]>([]);
  const [adbSerial, setAdbSerial] = useState("");
  const [phoneFiles, setPhoneFiles] = useState<PhoneFileEntry[]>([]);
  const [protoFiles, setProtoFiles] = useState<PhoneFileEntry[]>([]);
  const [phoneLoading, setPhoneLoading] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);

  // Détecte les appareils ADB (USB/Wi-Fi) pour la liste des fichiers du téléphone.
  useEffect(() => {
    let active = true;
    void (async () => {
      const status = await window.kimobile?.adb.status();
      if (!active || !status) return;
      const devices = (status.devices ?? []).filter((d) => d.state === "device");
      setAdbDevices(devices);
      setAdbSerial((prev) => (prev && devices.some((d) => d.serial === prev) ? prev : devices[0]?.serial ?? ""));
    })();
    return () => { active = false; };
  }, []);

  // Abonne la liste des fichiers envoyée par le téléphone via le protocole PC↔APK,
  // et rafraîchit la liste après une suppression réussie.
  useEffect(() => {
    let active = true;
    let unsubFiles: (() => void) | undefined;
    let unsubDelete: (() => void) | undefined;
    const dataApi = window.kimobile?.data;
    if (dataApi && typeof dataApi.onFilesList === "function") {
      unsubFiles = dataApi.onFilesList((items) => {
        if (!active || !Array.isArray(items)) return;
        setProtoFiles((prev) => {
          const merged = [...prev];
          for (const item of items) {
            if (!merged.some((f) => f.path === item.path)) {
              merged.push({ path: item.path, name: item.name, isDir: item.is_dir, source: "protocol" });
            }
          }
          return merged;
        });
      });
    }
    if (dataApi && typeof dataApi.onFilesDeleteResult === "function") {
      unsubDelete = dataApi.onFilesDeleteResult((result) => {
        if (!active || !result) return;
        if (!result.ok) {
          setPhoneError(result.error ?? "Échec de suppression");
        } else {
          void listPhoneFilesViaProtocol();
        }
      });
    }
    return () => {
      active = false;
      unsubFiles?.();
      unsubDelete?.();
    };
  }, []);

  // Fusionne la liste ADB et la liste du protocole (dédupliquée par path).
  const phoneEntries = useMemo(() => {
    const byPath = new Map<string, PhoneFileEntry>();
    for (const f of phoneFiles) byPath.set(f.path, f);
    for (const f of protoFiles) if (!byPath.has(f.path)) byPath.set(f.path, f);
    return [...byPath.values()];
  }, [phoneFiles, protoFiles]);

  async function listPhoneFiles() {
    if (!adbSerial) return;
    setPhoneLoading(true);
    setPhoneError(null);
    try {
      const r = await window.kimobile?.adb.shell(adbSerial, ["ls", "-R", "/sdcard"]);
      if (!r || !r.ok) {
        setPhoneError(r?.message ?? "Échec de la commande ls");
        setPhoneFiles([]);
        return;
      }
      setPhoneFiles(parseLsR(r.message ?? ""));
    } catch (e) {
      setPhoneError(e instanceof Error ? e.message : "Échec");
    } finally {
      setPhoneLoading(false);
    }
  }

  async function listPhoneFilesViaProtocol() {
    const dataApi = window.kimobile?.data;
    if (!dataApi || typeof dataApi.requestFiles !== "function") return;
    try {
      await dataApi.requestFiles();
    } catch (e) {
      setPhoneError(e instanceof Error ? e.message : "Échec");
    }
  }

  async function deletePhoneFile(entry: PhoneFileEntry) {
    if (!window.confirm(`Supprimer définitivement ${entry.isDir ? "le dossier" : "le fichier"} ${entry.path} sur le téléphone ?`)) return;
    setPhoneError(null);
    try {
      if (entry.source === "protocol") {
        const dataApi = window.kimobile?.data;
        if (!dataApi || typeof dataApi.deleteFile !== "function") { setPhoneError("Interface indisponible"); return; }
        const ok = await dataApi.deleteFile(entry.path);
        if (!ok) { setPhoneError("Échec de suppression"); return; }
        // La liste est rafraîchie dès que le téléphone confirme la suppression.
      } else {
        if (!adbSerial) return;
        const args = entry.isDir ? ["rm", "-rf", entry.path] : ["rm", entry.path];
        const r = await window.kimobile?.adb.shell(adbSerial, args);
        if (!r || !r.ok) { setPhoneError(r?.message ?? "Échec de suppression"); return; }
        await listPhoneFiles();
      }
    } catch (e) {
      setPhoneError(e instanceof Error ? e.message : "Échec");
    }
  }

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

      <section className="card">
        <div className="card-head">
          <div>
            <h2>Fichiers du téléphone</h2>
            <p className="muted small">via ADB {adbSerial ? `(${adbSerial})` : ""} · commande ls -R /sdcard, ou via protocole PC↔APK</p>
          </div>
          <button className="btn" onClick={() => void listPhoneFiles()} disabled={!adbSerial || phoneLoading}>Lister (ADB)</button>
          <button className="btn" onClick={() => void listPhoneFilesViaProtocol()} disabled={!window.kimobile?.data || typeof window.kimobile?.data?.requestFiles !== "function"}>Lister (protocole)</button>
        </div>
        <p className="muted">Liste tous les fichiers et dossiers présents sur le téléphone. La suppression est définitive.</p>
        {phoneError && <p className="error small">{phoneError}</p>}
        {phoneEntries.length === 0 ? (
          <p className="muted">Aucun fichier (cliquez sur « Lister » si un appareil ADB ou un téléphone connecté).</p>
        ) : (
          <ul className="file-list">
            {phoneEntries.map((f) => (
              <li key={f.path} className="file-row">
                <div className="file-main">
                  <div className="file-icon" aria-hidden="true">{f.isDir ? "DIR" : "FILE"}</div>
                  <div className="file-meta">
                    <strong className="file-name">{f.name}</strong>
                    <div className="muted small">{f.path}</div>
                  </div>
                </div>
                <div className="actions-row">
                  <button className="btn danger" onClick={() => void deletePhoneFile(f)} disabled={f.source === "adb" && !adbSerial}>Supprimer</button>
                </div>
              </li>
            ))}
          </ul>
        )}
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
