import { useEffect, useState } from "react";

/** Applications signalées par le téléphone, avec leur autorisation de transfert. */
export function useNotificationApps(): {
  apps: NotificationAppView[];
  setAllowed: (packages: string[]) => void;
} {
  const [apps, setApps] = useState<NotificationAppView[]>([]);

  useEffect(() => {
    const api = window.kimobile?.notifications;
    if (!api) return;
    let active = true;
    api.apps().then((list) => active && setApps(list));
    const unsubscribe = api.onApps((list) => active && setApps(list));
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const setAllowed = (packages: string[]) => {
    void window.kimobile?.notifications.setAllowed(packages);
  };

  return { apps, setAllowed };
}
