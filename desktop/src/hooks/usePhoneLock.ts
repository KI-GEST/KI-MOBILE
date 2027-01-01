import { useEffect, useState } from "react";

/** État partagé du verrouillage du téléphone (Accueil ↔ Localisation). */
export interface PhoneLockState {
  locked: boolean;
  busy: boolean;
  message: string | null;
}

let state: PhoneLockState = { locked: false, busy: false, message: null };
const listeners = new Set<(s: PhoneLockState) => void>();
let timer: number | null = null;
let initialized = false;

function publish(next: PhoneLockState): void {
  state = next;
  listeners.forEach((listener) => listener(next));
}

function ensureListener(): void {
  if (initialized) return;
  initialized = true;
  window.kimobile?.control.onPhoneResult((r) => {
    if (r.command !== "lock" && r.command !== "unlock") return;
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    if (r.ok) {
      publish({
        locked: r.command === "lock",
        busy: false,
        message: r.command === "lock" ? "Téléphone verrouillé." : "Téléphone déverrouillé.",
      });
    } else {
      publish({
        ...state,
        busy: false,
        message: r.command === "lock"
          ? `Verrouillage impossible : ${r.error ?? "erreur du téléphone"}`
          : `Déverrouillage impossible : ${r.error ?? "erreur du téléphone"}`,
      });
    }
  });
}

export function usePhoneLock(): PhoneLockState {
  const [view, setView] = useState<PhoneLockState>(state);
  useEffect(() => {
    ensureListener();
    listeners.add(setView);
    setView(state);
    return () => {
      listeners.delete(setView);
    };
  }, []);
  return view;
}

/** Bascule verrouiller/déverrouiller ; l'état affiché ne change qu'après confirmation du téléphone. */
export async function togglePhoneLock(): Promise<void> {
  if (state.busy) return;
  const action = state.locked ? "unlock" : "lock";
  publish({ ...state, busy: true, message: null });
  try {
    const r = await window.kimobile?.control.phone(action);
    if (!r?.ok) {
      publish({ ...state, busy: false, message: `Commande non envoyée : ${r?.error ?? "téléphone indisponible"}` });
      return;
    }
    // Ancienne APK sans confirmation : on réactive le bouton sans modifier l'état affiché.
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      publish({ ...state, busy: false, message: "Aucune confirmation du téléphone (version APK peut-être ancienne)." });
    }, 10_000);
  } catch (e) {
    publish({ ...state, busy: false, message: e instanceof Error ? e.message : "Commande impossible" });
  }
}
