import { useEffect, useState } from "react";
import { useDeviceState } from "../hooks/useDeviceState";

/** Au-delà de ce délai, les données sont signalées comme anciennes. */
const STALE_AFTER_MS = 15_000;

export function DeviceDashboard() {
  const device = useDeviceState();
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const status = device.status;
  if (!status || device.updatedAt === null) {
    return <p className="muted">En attente des premières données du téléphone…</p>;
  }

  const age = now - device.updatedAt;
  const stale = age > STALE_AFTER_MS;
  const storageRatio = status.storage_total_gb > 0 ? status.storage_used_gb / status.storage_total_gb : 0;

  return (
    <div className="dash">
      <div className="dash-meta">
        <span className={`status-pill ${device.connected ? "ok" : "off"}`}>
          <span className="dot" /> {device.connected ? "En ligne" : "Hors ligne"}
        </span>
        <span className="muted">
          {stale ? "Données anciennes" : `Mis à jour il y a ${Math.round(age / 1000)} s`}
          {device.connected && device.latencyMs !== null && ` · Latence ${device.latencyMs} ms`}
        </span>
      </div>

      <Meter
        label="Batterie"
        value={`${status.battery_percent} %`}
        ratio={status.battery_percent / 100}
        color={status.battery_percent <= 20 ? "#ef4444" : "#22c55e"}
      />
      <Meter
        label="Stockage"
        value={`${status.storage_used_gb.toFixed(1)} / ${status.storage_total_gb.toFixed(0)} Go`}
        ratio={storageRatio}
        color="#3b82f6"
      />
      <div className="kv">
        <span>Wi-Fi</span>
        <span className={status.wifi_connected ? "ok-text" : "muted"}>
          {status.wifi_connected ? "Connecté" : "Déconnecté"}
        </span>
      </div>
      <div className="kv">
        <span>Bluetooth</span>
        <span className={status.bluetooth_enabled ? "ok-text" : "muted"}>
          {status.bluetooth_enabled ? "Activé" : "Désactivé"}
        </span>
      </div>
    </div>
  );
}

function Meter({ label, value, ratio, color }: { label: string; value: string; ratio: number; color: string }) {
  const width = Math.min(100, Math.max(0, ratio * 100));
  return (
    <div className="meter">
      <div className="kv"><span>{label}</span><strong>{value}</strong></div>
      <div className="bar"><span style={{ width: `${width}%`, background: color }} /></div>
    </div>
  );
}
