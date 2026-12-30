import { useNotificationApps } from "../hooks/useNotificationApps";
import { useNotifications } from "../hooks/useNotifications";

const TIME = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function NotificationsView() {
  const items = useNotifications();
  const { apps, setAllowed } = useNotificationApps();
  const allowedPackages = apps.filter((a) => a.allowed).map((a) => a.package);

  function toggle(pkg: string) {
    const next = allowedPackages.includes(pkg)
      ? allowedPackages.filter((p) => p !== pkg)
      : [...allowedPackages, pkg];
    setAllowed(next);
  }

  return (
    <div className="notif-page">
      <section className="card">
        <h2>Applications</h2>
        <p className="muted">
          Aucune notification n'est transférée par défaut. Autorisez les applications dont vous voulez voir les notifications.
        </p>
        {apps.length === 0 ? (
          <p className="muted">Aucune application signalée pour le moment. Elles apparaissent dès qu'un téléphone appairé reçoit une notification.</p>
        ) : (
          <ul className="app-list">
            {apps.map((a) => (
              <li key={a.package} className="app-row">
                <div>
                  <strong>{a.app}</strong>
                  <span className="muted small">{a.package}</span>
                </div>
                <button className={`btn${a.allowed ? " primary" : ""}`} onClick={() => toggle(a.package)}>
                  {a.allowed ? "Autorisée" : "Bloquée"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Notifications reçues</h2>
          <span className="muted right">{items.length} reçue(s)</span>
        </div>
        {items.length === 0 ? (
          <p className="muted">Aucune notification pour le moment.</p>
        ) : (
          <ul className="notif-list">
            {items.map((n, i) => (
              <li key={`${n.timestamp_ms}-${i}`} className="notif">
                <div className="card-head">
                  <strong>{n.app}</strong>
                  <span className="muted right">{TIME.format(new Date(n.timestamp_ms))}</span>
                </div>
                {n.title && <span>{n.title}</span>}
                {n.body && <span className="muted">{n.body}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
