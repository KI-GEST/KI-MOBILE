import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import { useDeviceState } from "../hooks/useDeviceState";
import { usePhoneLock, togglePhoneLock } from "../hooks/usePhoneLock";

const DEFAULT_CENTER: [number, number] = [48.8566, 2.3522];
const DEFAULT_ZOOM = 5;
const FOCUS_ZOOM = 16;

// Vite + Leaflet : les URL d'icônes par défaut ne sont pas résolues automatiquement.
delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
});

const EMPTY: LocationStateView = {
  last: null,
  locating: false,
  error: null,
  watch: { enabled: false, intervalSec: 300 },
};

function formatAge(timestampMs: number, now: number): string {
  const delta = Math.max(0, Math.floor((now - timestampMs) / 1000));
  if (delta < 60) return `il y a ${delta} s`;
  if (delta < 3600) return `il y a ${Math.floor(delta / 60)} min`;
  const h = Math.floor(delta / 3600);
  const m = Math.floor((delta % 3600) / 60);
  return `il y a ${h} h ${m} min`;
}

export function LocationView() {
  const device = useDeviceState();
  const lock = usePhoneLock();
  const [state, setState] = useState<LocationStateView>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [watchInterval, setWatchInterval] = useState(300);
  const [commandMsg, setCommandMsg] = useState<string | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const circleRef = useRef<L.Circle | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const api = window.kimobile?.location;
    if (!api) return;
    let active = true;
    void api.state().then((s) => {
      if (!active) return;
      setState(s);
      setWatchInterval(s.watch.intervalSec);
    });
    const off = api.onState((s) => {
      if (!active) return;
      setState(s);
      setWatchInterval(s.watch.intervalSec);
    });
    return () => {
      active = false;
      off();
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;
    const map = L.map(container, { zoomControl: true, attributionControl: true }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);
    mapRef.current = map;
    // Le conteneur peut être animé à l'entrée : recalculer la taille après le rendu.
    window.setTimeout(() => map.invalidateSize(), 120);
    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      circleRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const pos = state.last;
    if (!map || !pos) return;
    const latlng: [number, number] = [pos.lat, pos.lon];
    if (!markerRef.current) {
      markerRef.current = L.marker(latlng).addTo(map);
    } else {
      markerRef.current.setLatLng(latlng);
    }
    markerRef.current.bindPopup(
      `<strong>Téléphone</strong><br/>${pos.lat.toFixed(6)}, ${pos.lon.toFixed(6)}<br/>± ${Math.round(pos.accuracy_m)} m`,
    );
    if (!circleRef.current) {
      circleRef.current = L.circle(latlng, {
        radius: Math.max(8, pos.accuracy_m),
        color: "#0078d4",
        weight: 1,
        fillColor: "#0078d4",
        fillOpacity: 0.12,
      }).addTo(map);
    } else {
      circleRef.current.setLatLng(latlng);
      circleRef.current.setRadius(Math.max(8, pos.accuracy_m));
    }
    map.setView(latlng, Math.max(map.getZoom(), FOCUS_ZOOM), { animate: true });
  }, [state.last?.id, state.last?.lat, state.last?.lon, state.last?.accuracy_m, state.last?.timestamp_ms]);

  const statusLabel = useMemo(() => {
    if (state.locating) return "Recherche de la position…";
    if (!device.connected) return "Téléphone hors ligne";
    return "Prêt";
  }, [state.locating, device.connected]);

  async function locateNow(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setCommandMsg(null);
    try {
      const r = await window.kimobile?.location.request();
      if (!r?.ok) setCommandMsg(r?.error ?? "Demande de localisation impossible.");
    } catch (e) {
      setCommandMsg(e instanceof Error ? e.message : "Demande de localisation impossible.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleWatch(): Promise<void> {
    const next = !state.watch.enabled;
    setBusy(true);
    setCommandMsg(null);
    try {
      const r = await window.kimobile?.location.watch(next, watchInterval);
      if (!r?.ok) setCommandMsg(r?.error ?? "Impossible de modifier le suivi.");
    } catch (e) {
      setCommandMsg(e instanceof Error ? e.message : "Impossible de modifier le suivi.");
    } finally {
      setBusy(false);
    }
  }

  async function copyCoords(): Promise<void> {
    const pos = state.last;
    if (!pos) return;
    const text = `${pos.lat.toFixed(6)}, ${pos.lon.toFixed(6)}`;
    try {
      await navigator.clipboard.writeText(text);
      setCommandMsg("Coordonnées copiées.");
    } catch {
      setCommandMsg(text);
    }
  }

  function openExternal(): void {
    const pos = state.last;
    if (!pos) return;
    const url = `https://www.openstreetmap.org/?mlat=${pos.lat}&mlon=${pos.lon}#map=17/${pos.lat}/${pos.lon}`;
    window.open(url, "_blank", "noopener,noreferrer");
  }

  function recenter(): void {
    const map = mapRef.current;
    const pos = state.last;
    if (!map) return;
    if (pos) map.setView([pos.lat, pos.lon], FOCUS_ZOOM, { animate: true });
    else map.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate: true });
  }

  async function runPhoneCommand(command: string): Promise<void> {
    const r = await window.kimobile?.control.phone(command);
    setCommandMsg(r?.ok ? `Commande envoyée : ${command}` : `Commande non envoyée : ${r?.error ?? "indisponible"}`);
  }

  const pos = state.last;
  const canLocate = !!window.kimobile && device.connected && !state.locating && !busy;

  return (
    <div className="location-view">
      <section className="card">
        <div className="card-head">
          <div>
            <h2>Localisation du téléphone</h2>
            <p className="muted small">
              Position demandée au téléphone appairé (GPS/réseau). La localisation n'est partagée qu'à votre demande, avec une notification visible sur le téléphone.
            </p>
          </div>
          <span className={`status-pill ${device.connected ? "ok" : "off"}`}>
            <span className="dot" />
            {statusLabel}
          </span>
        </div>

        <div className="location-layout">
          <div className="location-map-shell">
            <div
              ref={containerRef}
              className={`location-map${state.locating ? " locating" : ""}`}
              aria-label="Carte de localisation du téléphone"
              role="img"
            />
            {!pos && (
              <div className="location-map-empty">
                <strong>Aucune position connue</strong>
                <span className="muted small">Cliquez sur « Localiser maintenant » pour demander la position GPS du téléphone.</span>
              </div>
            )}
          </div>

          <div className="location-side">
            <div className="info-grid location-info">
              <div>
                <span className="muted">Latitude</span>
                <strong>{pos ? pos.lat.toFixed(6) : "—"}</strong>
              </div>
              <div>
                <span className="muted">Longitude</span>
                <strong>{pos ? pos.lon.toFixed(6) : "—"}</strong>
              </div>
              <div>
                <span className="muted">Précision</span>
                <strong>{pos ? `± ${Math.round(pos.accuracy_m)} m` : "—"}</strong>
              </div>
              <div>
                <span className="muted">Dernière mise à jour</span>
                <strong>{pos ? formatAge(pos.timestamp_ms, now) : "—"}</strong>
              </div>
              <div>
                <span className="muted">Source</span>
                <strong>{pos?.provider ?? "—"}</strong>
              </div>
              <div>
                <span className="muted">Horodatage</span>
                <strong>{pos ? new Date(pos.timestamp_ms).toLocaleString("fr-FR") : "—"}</strong>
              </div>
            </div>

            <div className="actions-row" style={{ marginTop: 14 }}>
              <button className="btn primary" onClick={() => void locateNow()} disabled={!canLocate}>
                {state.locating ? "Localisation…" : "Localiser maintenant"}
              </button>
              <button className="btn" onClick={recenter} disabled={!mapRef.current}>Recentrer</button>
              <button className="btn" onClick={() => void copyCoords()} disabled={!pos}>Copier</button>
              <button className="btn" onClick={openExternal} disabled={!pos}>Ouvrir la carte</button>
            </div>

            <div className="location-watch card-subtle">
              <div className="row-between">
                <div>
                  <strong>Suivi périodique</strong>
                  <p className="muted small">Demande la position automatiquement (désactivé par défaut).</p>
                </div>
                <button className={`btn${state.watch.enabled ? " primary" : ""}`} onClick={() => void toggleWatch()} disabled={!window.kimobile || !device.connected || busy}>
                  {state.watch.enabled ? "Désactiver" : "Activer"}
                </button>
              </div>
              <label className="location-interval">
                <span className="muted small">Intervalle</span>
                <select
                  className="select-input"
                  value={watchInterval}
                  onChange={(e) => setWatchInterval(Number(e.target.value))}
                  disabled={state.watch.enabled}
                  aria-label="Intervalle du suivi de localisation"
                >
                  <option value={300}>Toutes les 5 minutes</option>
                  <option value={900}>Toutes les 15 minutes</option>
                  <option value={1800}>Toutes les 30 minutes</option>
                  <option value={3600}>Toutes les 60 minutes</option>
                </select>
              </label>
            </div>

            {state.error && <p className="error small" role="status">{state.error}</p>}
            {commandMsg && <p className="muted small" role="status">{commandMsg}</p>}
            {!device.connected && <p className="muted small">Connectez le téléphone pour demander sa position.</p>}
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h2>Sécurité du téléphone</h2>
            <p className="muted small">Actions à distance sur le téléphone appairé (verrouillage, sonnerie).</p>
          </div>
        </div>
        <div className="actions-row">
          <button
            type="button"
            className={`btn${lock.locked ? " danger-btn" : " primary"}`}
            onClick={() => void togglePhoneLock()}
            disabled={!window.kimobile || !device.connected || lock.busy}
            aria-pressed={lock.locked}
          >
            {lock.busy ? "Patientez…" : lock.locked ? "Déverrouiller le téléphone" : "Verrouiller le téléphone"}
          </button>
          <button className="btn" onClick={() => void runPhoneCommand("ring")} disabled={!window.kimobile || !device.connected}>Faire sonner</button>
          <button className="btn" onClick={() => void runPhoneCommand("stop_ring")} disabled={!window.kimobile || !device.connected}>Arrêter la sonnerie</button>
        </div>
        {lock.message && (
          <p className="muted small" role="status" style={{ marginTop: 10, color: lock.message.startsWith("Téléphone") ? "var(--ok)" : undefined }}>
            {lock.message}
          </p>
        )}
        <p className="muted small" style={{ marginTop: 10 }}>
          Limite Android : le déverrouillage réveille l'écran mais ne peut pas contourner un code PIN/schéma sécurisé.
        </p>
      </section>
    </div>
  );
}
