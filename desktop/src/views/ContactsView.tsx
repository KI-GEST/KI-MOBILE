import { useEffect, useRef, useState } from "react";
import { useDeviceState } from "../hooks/useDeviceState";
import { useCallState } from "../hooks/useCallState";

export function ContactsView() {
  const device = useDeviceState();
  const call = useCallState();
  const [items, setItems] = useState<ContactInfoView[]>([]);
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

        <div className="card" style={{ padding: 14, marginBottom: 14 }}>
          <div className="card-head" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0 }}>Pavé numérique</h3>
            <span className="muted small">Appel passé par le téléphone</span>
          </div>
          <input
            className="sms-input"
            style={{ textAlign: "center", fontSize: 20, letterSpacing: 3, marginBottom: 10 }}
            placeholder="Numéro de téléphone"
            value={dial}
            onChange={(e) => setDial(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && dial.trim()) void callNumber(dial.trim(), dial.trim()); }}
          />
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, maxWidth: 260, margin: "0 auto" }}>
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"].map((k) => (
              <button
                key={k}
                className="btn"
                style={{ padding: "12px 0", fontSize: 18, textAlign: "center" }}
                onClick={() => setDial((d) => d + k)}
              >
                {k}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 10 }}>
            <button className="btn" onClick={() => setDial((d) => `+${d}`)} title="Ajouter +">+</button>
            <button className="btn" onClick={() => setDial((d) => d.slice(0, -1))}>Retour</button>
            <button className="btn" onClick={() => setDial("")}>Vider</button>
            <button
              className="btn primary"
              disabled={!dial.trim() || !window.kimobile || !device.connected || active || ringing}
              onClick={() => void callNumber(dial.trim(), dial.trim())}
            >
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

        {callError && <p className="muted small" style={{ color: "#e05252" }}>{callError}</p>}

        {items.length === 0 ? <p className="muted">Aucun contact reçu. Vérifie sur le téléphone l’autorisation Contacts, puis clique « Actualiser ».</p> : (
          <ul className="file-list">
            {items.map((c) => (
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
