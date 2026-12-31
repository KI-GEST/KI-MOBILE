import { useEffect, useState } from "react";

export function SettingsView() {
  const [startup, setStartup] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const api = window.kimobile?.startup;

  useEffect(() => {
    let active = true;
    if (!api) { setStartup(false); return; }
    void api.get().then((v) => { if (active) setStartup(v); }).catch(() => { if (active) setStartup(false); });
    return () => { active = false; };
  }, [api]);

  async function toggleStartup() {
    if (!api || startup === null) return;
    setBusy(true);
    setError(null);
    try {
      const next = await api.set(!startup);
      setStartup(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de modifier le démarrage automatique.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="files-page">
      <section className="card">
        <div className="card-head">
          <h2>Paramètres</h2>
        </div>
        <p className="muted">Réglages de l’application KI-MOBILE sur ce PC.</p>

        <div className="app-row" style={{ marginTop: 14 }}>
          <div>
            <strong>Démarrer avec Windows</strong>
            <span className="muted small">
              Lance KI-MOBILE automatiquement à l’ouverture de session (l’application reste dans la zone de notification).
            </span>
          </div>
          <button
            className={`btn${startup ? " primary" : ""}`}
            onClick={() => void toggleStartup()}
            disabled={!api || busy || startup === null}
          >
            {startup ? "Activé" : "Désactivé"}
          </button>
        </div>

        {error && <p className="error" style={{ marginTop: 10 }}>{error}</p>}

        <div className="drop-zone" style={{ marginTop: 16 }}>
          <div className="drop-zone-title">À propos</div>
          <p className="muted" style={{ margin: 0, lineHeight: 1.7 }}>
            KI-MOBILE · contrôle PC ↔ Android.<br />
            Le thème (clair/sombre) se change avec le bouton en haut à droite.<br />
            Le port d’appairage (8765) est autorisé automatiquement dans le pare-feu Windows au premier lancement.
          </p>
        </div>
      </section>
    </div>
  );
}
