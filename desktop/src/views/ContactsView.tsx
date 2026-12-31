import { useEffect, useRef, useState } from "react";
import { useDeviceState } from "../hooks/useDeviceState";
import { useCallState } from "../hooks/useCallState";

const DIAL_KEYS = [
  { key: "1", sub: "" },
  { key: "2", sub: "ABC" },
  { key: "3", sub: "DEF" },
  { key: "4", sub: "GHI" },
  { key: "5", sub: "JKL" },
  { key: "6", sub: "MNO" },
  { key: "7", sub: "PQRS" },
  { key: "8", sub: "TUV" },
  { key: "9", sub: "WXYZ" },
  { key: "*", sub: "" },
  { key: "0", sub: "+" },
  { key: "#", sub: "" },
];

function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\s.\-() ]/g, "");
}

export function ContactsView() {
  const device = useDeviceState();
  const call = useCallState();
  const [items, setItems] = useState<ContactInfoView[]>([]);
  const [search, setSearch] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [callError, setCallError] = useState<string | null>(null);
  const [dial, setDial] = useState("");
  const requested = useRef(false);

  useEffect(() => {
    const api = window.kimobile?.data;
    if (!api) return;
    let active = true;
    api.contacts().then((v) => active && setItems(v));
    const off = api.onContacts((v) => active && setItems(v));
    const off2 = api.onContactAddResult((r) => {
      if (!active) return;
      setMsg(r.ok ? "Contact ajouté sur le téléphone." : `Échec: ${r.error ?? "erreur"}`);
      if (r.ok) { setName(""); setPhone(""); }
    });
    const off3 = window.kimobile?.call.onResult((r) => {
      if (!active) return;
      setCallError(r.ok ? null : `Échec de l’appel : ${r.error ?? "erreur"}`);
    });
    return () => { active = false; off(); off2(); off3?.(); };
  }, []);

  useEffect(() => {
    if (device.connected && !requested.current) {
      requested.current = true;
      void window.kimobile?.data.requestContacts();
    }
    if (!device.connected) requested.current = false;
  }, [device.connected]);

  async function addContact() {
    const n = name.trim();
    const p = phone.trim();
    if (!n || !p) { setMsg("Nom et numéro requis."); return; }
    const sent = await window.kimobile?.data.addContact(n, p);
    setMsg(sent ? "Demande envoyée au téléphone..." : "Téléphone non connecté.");
  }

  async function callNumber(number: string, who: string) {
    setCallError(null);
    try {
      await window.kimobile?.call.start(number);
      setMsg(`Appel de ${who} en cours…`);
    } catch (e) {
      setCallError(e instanceof Error ? e.message : "Appel impossible");
    }
  }

  async function control(action: "accept" | "end") {
    try {
      await window.kimobile?.call.control(action);
    } catch (e) {
      setCallError(e instanceof Error ? e.message : "Commande impossible");
    }
  }

  const ringing = call?.state === "ringing";
  const active = call?.state === "offhook";
  const query = normalizeSearch(search.trim());
  const filtered = query
    ? items.filter((c) => normalizeSearch(c.name).includes(query) || normalizeSearch(c.phone).includes(query))
    : items;

  return (
    <div className="files-page">
      {(ringing || active) && (
        <section className="card" style={{ borderColor: active ? "#16a34a" : "#f59e0b" }}>
          <div className="card-head">
            <h2 style={{ margin: 0 }}>{ringing ? "Appel entrant" : "En communication"}</h2>
            <span className="muted">{call?.number || "Numéro inconnu"}</span>
          </div>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            {ringing && (
              <button className="btn primary" onClick={() => void control("accept")}>Décrocher</button>
            )}
            <button className="btn" onClick={() => void control("end")}>Raccrocher</button>
          </div>
          {callError && <p className="muted small" style={{ color: "#e05252" }}>{callError}</p>}
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Contacts</h2>
          <button className="btn" onClick={() => void window.kimobile?.data.requestContacts()} disabled={!window.kimobile || !device.connected}>
            Actualiser
          </button>
        </div>
        <p className="muted">Les contacts s’affichent automatiquement quand le téléphone est connecté (avec autorisation Contacts). Clique sur « Appeler » pour passer l’appel depuis le téléphone, ou compose un numéro avec le pavé numérique.</p>

        <div className="dialer" aria-label="Pavé numérique">
          <div className="dialer-head">
            <h3 style={{ margin: 0 }}>Pavé numérique</h3>
            <span className="muted small">Appel passé par le téléphone</span>
          </div>
          <div className="dialer-display">
            <input
              className="dialer-number"
              aria-label="Numéro à composer"
              inputMode="tel"
              placeholder="Numéro de téléphone"
              value={dial}
              onChange={(e) => setDial(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && dial.trim()) void callNumber(dial.trim(), dial.trim()); }}
            />
            {dial && (
              <button className="dialer-clear" type="button" onClick={() => setDial("")} title="Effacer le numéro" aria-label="Effacer le numéro">×</button>
            )}
          </div>
          <div className="dialer-keys">
            {DIAL_KEYS.map(({ key, sub }) => (
              <button
                key={key}
                type="button"
                className="dialer-key"
                aria-label={sub ? `${key} (${sub})` : key}
                onClick={() => setDial((d) => d + key)}
              >
                <span className="dialer-digit">{key}</span>
                {sub && <span className="dialer-sub">{sub}</span>}
              </button>
            ))}
          </div>
          <div className="dialer-actions">
            <button className="dialer-mini" type="button" onClick={() => setDial((d) => `+${d}`)} title="Ajouter +">+</button>
            <button className="dialer-mini" type="button" onClick={() => setDial((d) => d.slice(0, -1))} title="Supprimer le dernier chiffre">⌫</button>
            <button className="dialer-mini" type="button" onClick={() => setDial("")} title="Vider">Vider</button>
            <button
              className="dialer-call"
              type="button"
              disabled={!dial.trim() || !window.kimobile || !device.connected || active || ringing}
              onClick={() => void callNumber(dial.trim(), dial.trim())}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1.1-.2 1.2.4 2.5.6 3.8.6.6 0 1 .4 1 1V19c0 .6-.4 1-1 1C10.6 20 4 13.4 4 5c0-.6.4-1 1-1h3.4c.6 0 1 .4 1 1 0 1.3.2 2.6.6 3.8.1.4 0 .8-.2 1.1l-3.2 1z"/></svg>
              Appeler
            </button>
          </div>
        </div>

        <div className="card" style={{ padding: 14, marginBottom: 14 }}>
          <div className="card-head" style={{ marginBottom: 10 }}><h3 style={{ margin: 0 }}>Ajouter un contact</h3></div>
          <div className="compose" style={{ flexWrap: "wrap" }}>
            <input className="sms-input" placeholder="Nom" value={name} onChange={(e) => setName(e.target.value)} />
            <input className="sms-input" placeholder="Numéro" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <button className="btn primary" onClick={() => void addContact()} disabled={!window.kimobile || !device.connected}>Ajouter</button>
          </div>
          {msg && <p className="muted small" style={{ marginTop: 8 }}>{msg}</p>}
        </div>

        {callError && <p className="muted small" style={{ color: "#e05252", marginBottom: 10 }}>{callError}</p>}

        <div className="contact-search-bar">
          <div className="contact-search">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input
              className="sms-input"
              type="search"
              placeholder="Rechercher par nom ou numéro…"
              aria-label="Rechercher un contact par nom ou numéro"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button type="button" className="contact-search-clear" onClick={() => setSearch("")} title="Effacer la recherche" aria-label="Effacer la recherche">×</button>
            )}
          </div>
          {items.length > 0 && (
            <span className="muted small contact-count">
              {filtered.length} / {items.length}
            </span>
          )}
        </div>

        {items.length === 0 ? <p className="muted">Aucun contact reçu. Vérifie sur le téléphone l’autorisation Contacts, puis clique « Actualiser ».</p>
          : filtered.length === 0 ? <p className="muted">Aucun contact ne correspond à « {search.trim()} ».</p> : (
          <ul className="file-list">
            {filtered.map((c) => (
              <li key={c.id + c.phone} className="file-row">
                <div><strong>{c.name || "(sans nom)"}</strong><div className="muted small">{c.phone}</div></div>
                <button
                  className="btn primary"
                  disabled={!window.kimobile || !device.connected || active || ringing}
                  onClick={() => void callNumber(c.phone, c.name || c.phone)}
                >
                  Appeler
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
