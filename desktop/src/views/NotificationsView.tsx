import { useEffect, useMemo, useState } from "react";
import { useNotificationApps } from "../hooks/useNotificationApps";
import { useNotifications } from "../hooks/useNotifications";

const TIME = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const READ_KEY = "kimobile.notifications.read";

function loadRead(): Set<string> {
  try {
    const raw = localStorage.getItem(READ_KEY);
    return new Set<string>(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set<string>();
  }
}

function notifKey(n: PhoneNotificationView): string {
  return `${n.timestamp_ms}|${n.package}|${n.title}|${n.body}`;
}

export function NotificationsView() {
  const items = useNotifications();
  const { apps, setAllowed } = useNotificationApps();
  const allowedPackages = apps.filter((a) => a.allowed).map((a) => a.package);

  const [query, setQuery] = useState("");
  const [pkgFilter, setPkgFilter] = useState<string | null>(null);
  const [read, setRead] = useState<Set<string>>(() => loadRead());
  const [all, setAll] = useState(true);

  useEffect(() => {
    const api = window.kimobile?.notifications;
    if (!api) return;
    let active = true;
    void api.all().then((v) => active && setAll(v));
    const off = api.onAll?.((v) => active && setAll(v));
    return () => { active = false; off?.(); };
  }, []);

  async function toggleAll() {
    const next = !all;
    setAll(next);
    try {
      const saved = await window.kimobile?.notifications.setAll(next);
      if (typeof saved === "boolean") setAll(saved);
    } catch {
      setAll(!next);
    }
  }

  useEffect(() => {
    try {
      localStorage.setItem(READ_KEY, JSON.stringify([...read]));
    } catch {
      // stockage indisponible : les compteurs repartent à zéro au prochain lancement
    }
  }, [read]);

  /** Nombre de notifications par application (pour les compteurs de la liste). */
  const perApp = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of items) map.set(n.package, (map.get(n.package) ?? 0) + 1);
    return map;
  }, [items]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((n) => {
      if (pkgFilter && n.package !== pkgFilter) return false;
      if (!q) return true;
      return `${n.app} ${n.title} ${n.body}`.toLowerCase().includes(q);
    });
  }, [items, query, pkgFilter]);

  const unread = items.filter((n) => !read.has(notifKey(n))).length;

  function markRead(key: string) {
    setRead((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }

  function markAllRead() {
    setRead(new Set(items.map(notifKey)));
  }

  function clearAll() {
    if (items.length === 0) return;
    if (!window.confirm("Effacer toutes les notifications affichées ?")) return;
    void window.kimobile?.notifications.clear();
    setRead(new Set());
  }

  function toggle(pkg: string) {
    const next = allowedPackages.includes(pkg)
      ? allowedPackages.filter((p) => p !== pkg)
      : [...allowedPackages, pkg];
    setAllowed(next);
  }

  return (
    <div className="notif-page">
      <section className="card">
        <div className="card-head">
          <h2>Applications</h2>
          <span className="muted right">{apps.filter((a) => a.allowed).length} autorisée(s)</span>
        </div>
        <div className="app-row" style={{ marginBottom: 12 }}>
          <div>
            <strong>Toutes les notifications</strong>
            <span className="muted small">
              Copie chaque notification du téléphone sur le PC, quelles que soient les applications
              (pratique quand les applications diffèrent d’un téléphone à l’autre).
              Sinon, seules les applications autorisées ci-dessous sont transférées.
            </span>
          </div>
          <button className={`btn${all ? " primary" : ""}`} onClick={() => void toggleAll()} disabled={!window.kimobile}>
            {all ? "Activées" : "Désactivées"}
          </button>
        </div>
        <p className="muted">
          {all
            ? "Toutes les notifications reçues sur le téléphone sont affichées ci-dessous."
            : "Aucune notification n'est transférée pour les applications non autorisées. Autorisez celles dont vous voulez voir les notifications."}
        </p>
        {apps.length === 0 ? (
          <p className="muted">Aucune application signalée pour le moment. Elles apparaissent dès qu'un téléphone appairé reçoit une notification.</p>
        ) : (
          <ul className="app-list">
            {apps.map((a) => (
              <li key={a.package} className="app-row">
                <div>
                  <strong>{a.app}</strong>
                  <span className="muted small">{a.package} · {perApp.get(a.package) ?? 0} notification(s)</span>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    className={`btn${pkgFilter === a.package ? " primary" : ""}`}
                    onClick={() => setPkgFilter(pkgFilter === a.package ? null : a.package)}
                    disabled={(perApp.get(a.package) ?? 0) === 0}
                  >
                    {pkgFilter === a.package ? "Affichées" : "Voir"}
                  </button>
                  <button className={`btn${a.allowed ? " primary" : ""}`} onClick={() => toggle(a.package)}>
                    {a.allowed ? "Autorisée" : "Bloquée"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Notifications reçues</h2>
          <span className="muted right">
            {items.length} reçue(s){unread > 0 ? ` · ${unread} non lue(s)` : ""}
          </span>
        </div>

        <div className="compose" style={{ marginBottom: 12 }}>
          <input
            className="sms-input"
            placeholder="Rechercher (application, titre, contenu…)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="btn" onClick={markAllRead} disabled={unread === 0}>Tout marquer lu</button>
          <button className="btn" onClick={clearAll} disabled={items.length === 0}>Effacer</button>
        </div>

        {pkgFilter && (
          <p className="muted small">
            Filtre : <strong>{apps.find((a) => a.package === pkgFilter)?.app ?? pkgFilter}</strong>{" "}
            <button className="btn" style={{ marginLeft: 8 }} onClick={() => setPkgFilter(null)}>Retirer le filtre</button>
          </p>
        )}

        {visible.length === 0 ? (
          <p className="muted">
            {items.length === 0
              ? "Aucune notification pour le moment."
              : "Aucune notification ne correspond à la recherche."}
          </p>
        ) : (
          <ul className="notif-list">
            {visible.map((n) => {
              const key = notifKey(n);
              const isRead = read.has(key);
              return (
                <li
                  key={key}
                  className="notif"
                  style={{ opacity: isRead ? 0.65 : 1, cursor: isRead ? "default" : "pointer" }}
                  onClick={() => markRead(key)}
                >
                  <div className="card-head">
                    <strong>{n.app}</strong>
                    <span className="muted right">
                      {!isRead && <span style={{ color: "var(--accent, #38bdf8)", marginRight: 8 }}>● Nouveau</span>}
                      {TIME.format(new Date(n.timestamp_ms))}
                    </span>
                  </div>
                  {n.title && <span>{n.title}</span>}
                  {n.body && <span className="muted">{n.body}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
