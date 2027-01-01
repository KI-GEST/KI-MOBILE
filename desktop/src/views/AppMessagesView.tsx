import { useMemo, useState } from "react";
import { useNotifications } from "../hooks/useNotifications";

const APP_PACKAGES: Record<string, string> = {
  "com.whatsapp": "WhatsApp",
  "org.telegram.messenger": "Telegram",
};

const TIME = new Intl.DateTimeFormat("fr-FR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

type Filter = "all" | "whatsapp" | "telegram";

interface Conversation {
  key: string;
  pkg: string;
  app: string;
  title: string;
  messages: PhoneNotificationView[];
  lastAt: number;
}

function group(items: PhoneNotificationView[]): Conversation[] {
  const byKey = new Map<string, PhoneNotificationView[]>();
  for (const n of items) {
    const title = n.title?.trim() || n.app || n.package;
    const key = `${n.package}\0${title}`;
    const list = byKey.get(key) ?? [];
    list.push({ ...n, title });
    byKey.set(key, list);
  }
  return [...byKey.entries()]
    .map(([key, list]) => {
      const sorted = [...list].sort((a, b) => a.timestamp_ms - b.timestamp_ms);
      const first = sorted[0];
      return {
        key,
        pkg: first.package,
        app: APP_PACKAGES[first.package] ?? first.app ?? first.package,
        title: first.title?.trim() || first.app || first.package,
        messages: sorted,
        lastAt: sorted[sorted.length - 1]?.timestamp_ms ?? 0,
      };
    })
    .sort((a, b) => b.lastAt - a.lastAt);
}

export function AppMessagesView() {
  const notifications = useNotifications();
  const [filter, setFilter] = useState<Filter>("whatsapp");
  const [selected, setSelected] = useState<string | null>(null);

  const items = useMemo(
    () =>
      notifications.filter((n) => {
        if (!(n.package in APP_PACKAGES)) return false;
        if (filter === "whatsapp") return n.package === "com.whatsapp";
        if (filter === "telegram") return n.package === "org.telegram.messenger";
        return true;
      }),
    [notifications, filter],
  );

  const conversations = useMemo(() => group(items), [items]);
  const active = conversations.find((c) => c.key === selected) ?? conversations[0] ?? null;

  return (
    <div className="messages-page">
      <section className="card">
        <div className="card-head">
          <h2>Messagerie (WhatsApp / Telegram)</h2>
          <span className="muted">Discussions issues des notifications</span>
        </div>
        <p className="muted">
          Affiche les discussions WhatsApp/Telegram détectées à partir des notifications reçues sur le téléphone.
          Ce n’est pas l’historique complet de WhatsApp (inaccessible sans API officielle) : seules les discussions
          ayant généré une notification depuis l’activation apparaissent. L’envoi n’est pas supporté.
        </p>

        <div className="actions-row" style={{ marginBottom: 12 }}>
          <label className="muted small">
            Afficher{" "}
            <select
              className="sms-input"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value as Filter);
                setSelected(null);
              }}
              aria-label="Filtrer l’application"
            >
              <option value="whatsapp">WhatsApp</option>
              <option value="telegram">Telegram</option>
              <option value="all">WhatsApp + Telegram</option>
            </select>
          </label>
          <span className="muted small">{conversations.length} discussion(s)</span>
        </div>

        {conversations.length === 0 ? (
          <p className="muted sms-empty">
            Aucune discussion pour l’instant. Autorise WhatsApp/Telegram dans « Notifications », puis attends une
            notification (les messages reçus avant l’activation ne peuvent pas être récupérés).
          </p>
        ) : (
          <div className="sms-layout">
            <ul className="sms-conversations">
              {conversations.map((c) => (
                <li key={c.key}>
                  <button
                    type="button"
                    className={`sms-thread${active?.key === c.key ? " active" : ""}`}
                    onClick={() => setSelected(c.key)}
                  >
                    <strong>{c.title}</strong>
                    <span className="muted small">{c.app}</span>
                    <span className="muted small">{c.messages[c.messages.length - 1]?.body}</span>
                    <span className="muted small right">{TIME.format(new Date(c.lastAt))}</span>
                  </button>
                </li>
              ))}
            </ul>

            <div className="sms-thread-view">
              <div className="card-head">
                <div>
                  <h3 style={{ margin: 0 }}>{active?.title ?? "Discussion"}</h3>
                  <span className="muted small">{active?.app}</span>
                </div>
                <span className="muted small">{active ? `${active.messages.length} message(s)` : ""}</span>
              </div>
              <div className="sms-messages">
                {active?.messages.map((m, i) => (
                  <div key={`${m.package}-${m.timestamp_ms}-${i}`} className="sms-bubble in">
                    <span>{m.body || <em className="muted">(notification sans texte)</em>}</span>
                    <span className="muted small">{TIME.format(new Date(m.timestamp_ms))}</span>
                  </div>
                ))}
              </div>
              <p className="muted small" style={{ marginTop: 12 }}>
                Messages affichés à partir des notifications reçues. Pas d’envoi possible.
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
