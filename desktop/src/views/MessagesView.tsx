import { useEffect, useMemo, useState } from "react";
import { useDeviceState } from "../hooks/useDeviceState";
import { useSms } from "../hooks/useSms";

const TIME = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

interface Conversation {
  address: string;
  messages: SmsView[];
  lastAt: number;
}

function groupConversations(messages: SmsView[]): Conversation[] {
  const byAddress = new Map<string, SmsView[]>();
  for (const msg of messages) {
    const list = byAddress.get(msg.address) ?? [];
    list.push(msg);
    byAddress.set(msg.address, list);
  }
  return [...byAddress.entries()]
    .map(([address, list]) => ({
      address,
      messages: list.sort((a, b) => a.timestamp_ms - b.timestamp_ms),
      lastAt: list[list.length - 1]?.timestamp_ms ?? 0,
    }))
    .sort((a, b) => b.lastAt - a.lastAt);
}

export function MessagesView() {
  const { enabled, messages, setEnabled, send, lastResult } = useSms();
  const device = useDeviceState();
  const [selected, setSelected] = useState<string | null>(null);
  const [manualAddress, setManualAddress] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);

  const conversations = useMemo(() => groupConversations(messages), [messages]);
  const active = conversations.find((c) => c.address === selected) ?? conversations[0] ?? null;
  const address = manualAddress.trim();

  useEffect(() => {
    if (active && !manualAddress) setManualAddress(active.address);
  }, [active, manualAddress]);

  async function onSend() {
    const text = body.trim();
    if (!address || !text || !device.connected || sending) return;
    setSending(true);
    try {
      const id = await send(address, text);
      if (id !== null) setBody("");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="messages-page">
      <section className="card">
        <div className="card-head">
          <h2>Messagerie SMS</h2>
          <span className={`status-pill ${enabled && device.connected ? "ok" : "off"}`}>
            <span className="dot" /> {enabled ? "SMS activés" : "SMS désactivés"}
          </span>
        </div>

        {!enabled ? (
          <div className="sms-consent">
            <p>
              Les SMS contiennent des données personnelles (codes de validation, messages privés).
              Aucun SMS n'est lu ni transféré tant que vous n'activez pas cette option.
            </p>
            <p className="muted">
              Sur le téléphone, accordez aussi les permissions « Lire les SMS » et « Envoyer des SMS »
              depuis l'écran KI-MOBILE.
            </p>
            <button className="btn primary" onClick={() => setEnabled(true)} disabled={!window.kimobile}>
              Autoriser l'accès aux SMS
            </button>
          </div>
        ) : (
          <>
            <div className="actions-row sms-bar">
              <span className="muted">
                {device.connected
                  ? `${messages.length} SMS mémorisé(s) · envoi via le téléphone`
                  : "Téléphone hors ligne : lecture et envoi indisponibles"}
              </span>
              <button className="btn right" onClick={() => setEnabled(false)}>Désactiver l'accès aux SMS</button>
            </div>

            {conversations.length === 0 ? (
              <p className="muted sms-empty">
                En attente des SMS du téléphone… Les SMS s’affichent automatiquement dès la connexion. Si rien n’apparaît, accordez « Lire les SMS » et « Envoyer des SMS » sur le téléphone (demande automatique au premier lancement) et vérifiez que « SMS activés » est bien sélectionné ci-dessus.
              </p>
            ) : (
              <div className="sms-layout">
                <ul className="sms-conversations">
                  {conversations.map((c) => (
                    <li key={c.address}>
                      <button
                        className={`sms-thread${active?.address === c.address ? " active" : ""}`}
                        onClick={() => {
                          setSelected(c.address);
                          setManualAddress(c.address);
                        }}
                      >
                        <strong>{c.address}</strong>
                        <span className="muted small">{c.messages[c.messages.length - 1]?.body}</span>
                        <span className="muted small right">{TIME.format(new Date(c.lastAt))}</span>
                      </button>
                    </li>
                  ))}
                </ul>

                <div className="sms-thread-view">
                  <div className="sms-messages">
                    {active?.messages.map((m) => (
                      <div key={`${m.address}-${m.id}`} className={`sms-bubble ${m.outgoing ? "out" : "in"}`}>
                        <span>{m.body}</span>
                        <span className="muted small">{TIME.format(new Date(m.timestamp_ms))}</span>
                      </div>
                    ))}
                  </div>

                  <div className="compose">
                    <input
                      className="sms-input"
                      placeholder="Numéro du destinataire"
                      value={manualAddress}
                      onChange={(e) => setManualAddress(e.target.value)}
                      aria-label="Numéro du destinataire"
                    />
                    <input
                      className="sms-input"
                      placeholder="Écrire un SMS…"
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && void onSend()}
                      aria-label="Message"
                    />
                    <button className="btn primary" onClick={onSend} disabled={!address || !body.trim() || !device.connected || sending}>
                      {sending ? "Envoi…" : "Envoyer"}
                    </button>
                  </div>
                  {lastResult && !lastResult.ok && (
                    <p className="error small">Échec de l'envoi : {lastResult.error ?? "erreur inconnue"}</p>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
