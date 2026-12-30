import { useEffect, useRef, useState } from "react";

export interface AdbMirrorFrame {
  ok: boolean;
  error?: string;
  mime?: string;
  data?: string;
}

/**
 * Capture en continu (poll) l'écran du téléphone via `adb screencap`
 * pour le numéro de série donné. Démarrée automatiquement dès que [serial] est défini.
 */
export function useAdbMirror(serial: string | null | undefined, intervalMs = 800): { frame: AdbMirrorFrame | null; error: string | null } {
  const [frame, setFrame] = useState<AdbMirrorFrame | null>(null);
  const [error, setError] = useState<string | null>(null);
  const serialRef = useRef<string | null | undefined>(serial);
  serialRef.current = serial;

  useEffect(() => {
    const current = serial;
    if (!current) return;
    let cancelled = false;
    let timer: number | undefined;

    const tick = async () => {
      if (cancelled || !serialRef.current) return;
      try {
        const api = window.kimobile?.adb;
        if (!api || !api.screencap) {
          if (!cancelled) setError("API ADB indisponible");
          return;
        }
        const res = await api.screencap(serialRef.current);
        if (cancelled) return;
        if (res && res.ok && res.data && res.mime) {
          setFrame(res);
          setError(null);
        } else if (res && res.error) {
          setError(res.error);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Capture impossible");
      }
      if (!cancelled && serialRef.current) {
        timer = window.setTimeout(tick, intervalMs);
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [serial, intervalMs]);

  return { frame, error };
}
