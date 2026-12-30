import { useEffect, useState } from "react";

export const NO_DEVICE: DeviceStateView = { connected: false, status: null, updatedAt: null, latencyMs: null };

/** État du téléphone (connexion et dernier statut reçu), mis à jour en direct. */
export function useDeviceState(): DeviceStateView {
  const [state, setState] = useState<DeviceStateView>(NO_DEVICE);

  useEffect(() => {
    const api = window.kimobile?.device;
    if (!api) return;
    let active = true;
    api.state().then((s) => active && setState(s));
    const unsubscribe = api.onState((s) => active && setState(s));
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return state;
}
