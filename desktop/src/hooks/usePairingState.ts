import { useEffect, useState } from "react";

export const NOT_PAIRED: PairingStateView = { paired: false, deviceName: null, brand: null, model: null, androidVersion: null, androidRelease: null, ip_address: null, pairedAt: null };

/** État d'appairage tenu par le processus principal, mis à jour en direct. */
export function usePairingState(): PairingStateView {
  const [state, setState] = useState<PairingStateView>(NOT_PAIRED);

  useEffect(() => {
    const api = window.kimobile?.pairing;
    if (!api) return;
    let active = true;
    api.status().then((s) => active && setState(s));
    const unsubscribe = api.onState((s) => active && setState(s));
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return state;
}
