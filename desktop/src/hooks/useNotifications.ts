import { useEffect, useState } from "react";

/** Notifications reçues du téléphone, les plus récentes en premier. */
export function useNotifications(): PhoneNotificationView[] {
  const [items, setItems] = useState<PhoneNotificationView[]>([]);

  useEffect(() => {
    const api = window.kimobile?.notifications;
    if (!api) return;
    let active = true;
    api.list().then((list) => active && setItems(list));
    const unsubscribe = api.onNew((n) => active && setItems((prev) => [n, ...prev].slice(0, 100)));
    const offCleared = api.onCleared?.(() => active && setItems([]));
    return () => {
      active = false;
      unsubscribe();
      offCleared?.();
    };
  }, []);

  return items;
}
