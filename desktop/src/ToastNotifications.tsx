import { useCallback, useEffect, useRef, useState } from "react";

interface ToastItem {
  id: number;
  package: string;
  app: string;
  title: string;
  body: string;
  leaving?: boolean;
}

const MAX_TOASTS = 4;
const AUTO_CLOSE_MS = 5000;
const EXIT_MS = 350;

function initials(text: string): string {
  const clean = text.trim();
  if (!clean) return "KM";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

export function ToastNotifications({ onOpen }: { onOpen: (view: string) => void }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const clearTimer = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
  }, []);

  const remove = useCallback((id: number) => {
    clearTimer(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, [clearTimer]);

  const hide = useCallback((id: number) => {
    clearTimer(id);
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    const t = setTimeout(() => remove(id), EXIT_MS);
    timers.current.set(id, t);
  }, [clearTimer, remove]);

  useEffect(() => {
    const api = window.kimobile?.notifications;
    if (!api) return;
    const unsubscribe = api.onNew((raw: unknown) => {
      const n = raw as Partial<PhoneNotificationView> | null;
      if (!n || typeof n !== "object") return;
      const id = nextId.current++;
      const toast: ToastItem = {
        id,
        package: n.package ?? "",
        app: n.app || n.package || "KI-MOBILE",
        title: n.title || n.app || "Notification",
        body: n.body || "",
      };
      setToasts((prev) => [...prev, toast].slice(-MAX_TOASTS));
      const t = setTimeout(() => hide(id), AUTO_CLOSE_MS);
      timers.current.set(id, t);
    });
    return () => {
      unsubscribe();
      for (const t of timers.current.values()) clearTimeout(t);
      timers.current.clear();
    };
  }, [hide]);

  function openToast(toast: ToastItem) {
    const view = toast.package === "com.whatsapp" || toast.package === "org.telegram.messenger"
      ? "WhatsApp/Telegram"
      : "Notifications";
    hide(toast.id);
    onOpen(view);
  }

  return (
    <div className="toast-container" aria-live="polite" aria-label="Notifications du téléphone">
      {toasts.map((t) => (
        <div key={t.id} className={`win-toast${t.leaving ? "" : " show"}`} role="status">
          <div className="toast-header">
            <div className="app-info">
              <div className="app-icon">{t.app.slice(0, 1).toUpperCase()}</div>
              <span>{t.app}</span>
            </div>
            <button type="button" className="close-btn" onClick={() => hide(t.id)} aria-label="Fermer la notification">
              ✕
            </button>
          </div>
          <div className="toast-body">
            <div className="toast-avatar">{initials(t.title)}</div>
            <div className="toast-text">
              <h4>{t.title}</h4>
              <p>{t.body || "(notification sans texte)"}</p>
            </div>
          </div>
          <div className="toast-actions">
            <button type="button" className="toast-btn primary" onClick={() => openToast(t)}>Ouvrir</button>
            <button type="button" className="toast-btn" onClick={() => hide(t.id)}>Ignorer</button>
          </div>
        </div>
      ))}
    </div>
  );
}
