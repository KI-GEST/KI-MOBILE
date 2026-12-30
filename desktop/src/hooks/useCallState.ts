import { useEffect, useState } from "react";

/** État de l’appel en cours sur le téléphone (null = aucun appel). */
export function useCallState(): CallStateView | null {
  const [state, setState] = useState<CallStateView | null>(null);

  useEffect(() => {
    const api = window.kimobile?.call;
    if (!api) return;
    let active = true;
    api.state().then((s) => active && setState(s));
    const off = api.onState((s) => active && setState(s));
    return () => { active = false; off(); };
  }, []);

  return state;
}
