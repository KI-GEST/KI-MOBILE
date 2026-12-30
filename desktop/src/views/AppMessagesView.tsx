import { useNotifications } from "../hooks/useNotifications";

const APP_PACKAGES: Record<string, string> = {
  "com.whatsapp": "WhatsApp",
  "org.telegram.messenger": "Telegram",
};

function label(pkg: string, app: string): string {
  return APP_PACKAGES[pkg] ?? app ?? pkg;
}

export function AppMessagesView() {
  const notifications = useNotifications();
  const items = notifications.filter((n) => n.package in APP_PACKAGES);

  return (
    <div className="files-page">
      <section className="card">
        <div className="card-head">
          <h2>Messagerie (WhatsApp / Telegram)</h2>
          <span className="muted">Lecture via notifications (pas d’envoi API officiel)</span>
        </div>
        <p className="muted">
          Affiche les notifications reçues de WhatsApp/Telegram quand l’application est autorisée dans « Notifications ».
          Aucune donnée de démonstration. L’envoi de messages WhatsApp/Telegram n’est pas supporté par une API officielle.
        </p>
        {items.length === 0 ? (
          <p className="muted">Aucun message reçu. Autorise WhatsApp/Telegram dans « Notifications » puis attends une notification.</p>
        ) : (
          <ul className="file-list">
            {items.map((n, i) => (
              <li key={`${n.timestamp_ms}-${i}`} className="file-row">
                <div>
                  <strong>{label(n.package, n.app)}</strong> <span className="muted small">{n.title}</span>
                  <div className="muted small">{n.body}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
