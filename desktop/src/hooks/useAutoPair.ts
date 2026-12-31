import { useEffect, useState } from "react";

const INITIAL: AutoPairStatusView = {
  phoneDetected: false,
  state: "waiting",
  message: "En attente de l’APK sur le réseau local…",
};

/** Détection de l'APK ouvert sur le réseau et état de l'appairage/reconnexion automatique. */
export function useAutoPair(): AutoPairStatusView {
  const [status, setStatus] = useState<AutoPairStatusView>(INITIAL);

  useEffect(() => {
    const api = window.kimobile?.pairing;
    if (!api) return;
    let active = true;
    void api.autoStatus().then((s) => active && setStatus(s));
    const off = api.onAutoStatus((s) => active && setStatus(s));
    const timer = window.setInterval(() => {
      void api.autoCheck().then((s) => active && setStatus(s));
    }, 5_000);
    return () => {
      active = false;
      off();
      window.clearInterval(timer);
    };
  }, []);

  return status;
}
