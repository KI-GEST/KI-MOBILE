import { useEffect, useRef, useState } from "react";
import { useDeviceState } from "../hooks/useDeviceState";

export function ContactsView() {
  const device = useDeviceState();
  const [items, setItems] = useState<ContactInfoView[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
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
    return () => { active = false; off(); off2(); };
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

  return (
    <div className="files-page">
      <section className="card">
        <div className="card-head">
          <h2>Contacts</h2>
          <button className="btn" onClick={() => void window.kimobile?.data.requestContacts()} disabled={!window.kimobile || !device.connected}>
            Actualiser
          </button>
        </div>
        <p className="muted">Les contacts s’affichent automatiquement quand le téléphone est connecté (avec autorisation Contacts).</p>

        <div className="card" style={{ padding: 14, marginBottom: 14 }}>
          <div className="card-head" style={{ marginBottom: 10 }}><h3 style={{ margin: 0 }}>Ajouter un contact</h3></div>
          <div className="compose" style={{ flexWrap: "wrap" }}>
            <input className="sms-input" placeholder="Nom" value={name} onChange={(e) => setName(e.target.value)} />
            <input className="sms-input" placeholder="Numéro" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <button className="btn primary" onClick={() => void addContact()} disabled={!window.kimobile || !device.connected}>Ajouter</button>
          </div>
          {msg && <p className="muted small" style={{ marginTop: 8 }}>{msg}</p>}
        </div>

        {items.length === 0 ? <p className="muted">Aucun contact reçu. Vérifie sur le téléphone l’autorisation Contacts, puis clique « Actualiser ».</p> : (
          <ul className="file-list">
            {items.map((c) => (
              <li key={c.id + c.phone} className="file-row"><div><strong>{c.name || "(sans nom)"}</strong><div className="muted small">{c.phone}</div></div></li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
