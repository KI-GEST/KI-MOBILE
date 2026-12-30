import { useEffect, useRef, useState } from "react";
import { useDeviceState } from "../hooks/useDeviceState";

const FMT = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function AgendaView() {
  const device = useDeviceState();
  const [items, setItems] = useState<CalendarEventInfoView[]>([]);
  const requested = useRef(false);

  useEffect(() => {
    const api = window.kimobile?.data;
    if (!api) return;
    let active = true;
    api.calendar().then((v) => active && setItems(v));
    const off = api.onCalendar((v) => active && setItems(v));
    return () => { active = false; off(); };
  }, []);

  useEffect(() => {
    if (device.connected && !requested.current) {
      requested.current = true;
      void window.kimobile?.data.requestCalendar();
    }
    if (!device.connected) requested.current = false;
  }, [device.connected]);

  return (
    <div className="files-page">
      <section className="card">
        <div className="card-head">
          <h2>Agenda</h2>
          <button className="btn" onClick={() => void window.kimobile?.data.requestCalendar()} disabled={!window.kimobile || !device.connected}>
            Actualiser
          </button>
        </div>
        <p className="muted">Aucune donnée de démonstration. Les événements s’affichent après autorisation et réponse du téléphone.</p>
        {items.length === 0 ? <p className="muted">Aucun événement reçu. Vérifie sur le téléphone l’autorisation Agenda, puis clique « Actualiser ».</p> : (
          <ul className="file-list">
            {items.map((e) => (
              <li key={e.id} className="file-row">
                <div>
                  <strong>{e.title || "(sans titre)"}</strong>
                  <div className="muted small">
                    {e.start_ms ? FMT.format(new Date(e.start_ms)) : ""}
                    {e.end_ms ? ` → ${FMT.format(new Date(e.end_ms))}` : ""}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
