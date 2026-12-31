import { useEffect, useState } from "react";
import QRCode from "qrcode";

type Status = "loading" | "ready" | "error";

/** Affiche le QR code d'appairage, avec choix de l'IP, compte à rebours et renouvellement. */
export function PairingDialog({ onClose }: { onClose: () => void }) {
  const [offer, setOffer] = useState<PairingOfferView | null>(null);
  const [qrSrc, setQrSrc] = useState("");
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const [host, setHost] = useState("");
  const [customHost, setCustomHost] = useState("");

  async function createOffer(selectedHost?: string) {
    setStatus("loading");
    setError("");
    try {
      const next = await window.kimobile?.pairing.prepare(selectedHost || undefined);
      if (!next) throw new Error("Fonction disponible uniquement dans l'application de bureau");
      setQrSrc(await QRCode.toDataURL(next.uri, { margin: 2, width: 240, errorCorrectionLevel: "M" }));
      setOffer(next);
      setHost(next.host);
      setStatus("ready");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    }
  }

  useEffect(() => {
    void createOffer();
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const remaining = offer ? Math.max(0, Math.ceil((offer.expiresAtMs - now) / 1000)) : 0;
  const expired = offer !== null && remaining === 0;

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="pairing-title">
      <div className="dialog">
        <div className="card-head">
          <h2 id="pairing-title">Appairer un téléphone</h2>
          <button className="btn right" onClick={onClose}>Fermer</button>
        </div>

        {status === "loading" && <p className="muted">Préparation du code…</p>}
        {status === "error" && <p className="error">{error}</p>}

        {offer && (
          <div style={{ marginBottom: 12 }}>
            <label className="muted small" htmlFor="pair-host">IP du PC (à choisir selon le réseau du téléphone)</label>
            <div className="actions-row" style={{ marginTop: 6 }}>
              <select
                id="pair-host"
                className="select-input"
                value={host}
                onChange={(e) => { const v = e.target.value; setHost(v); void createOffer(v); }}
              >
                {offer.hosts.map((h) => (
                  <option key={`${h.name}-${h.address}`} value={h.address}>
                    {h.address} — {h.name}{h.score <= 1 ? " (VPN/Tailscale)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <p className="muted small" style={{ marginTop: 6 }}>
              Si le téléphone est sur un autre réseau, choisis l’IP Tailscale (les deux appareils doivent être sur le même tailnet) ou saisis une adresse personnalisée ci-dessous.
            </p>
            <div className="actions-row" style={{ marginTop: 8 }}>
              <input
                aria-label="Adresse personnalisée du PC"
                className="select-input"
                placeholder="IP ou nom d’hôte (ex. pc.tailnet.ts.net)"
                value={customHost}
                onChange={(e) => setCustomHost(e.target.value)}
              />
              <button
                className="btn"
                disabled={!customHost.trim()}
                onClick={() => void createOffer(customHost.trim())}
              >
                Utiliser cette adresse
              </button>
            </div>
          </div>
        )}

        {status === "ready" && offer && (
          <>
            <img className="qr" src={qrSrc} alt="QR code d'appairage" width={240} height={240} />
            <p>Ouvrez KI-MOBILE sur le téléphone et scannez ce code.</p>
            <p className="muted">
              Code de secours : <strong className="code">{offer.code}</strong>
            </p>
            <p className={expired ? "error" : "muted"}>
              {expired ? "Code expiré" : `Valable encore ${remaining} s`}
            </p>
            <button className="btn" onClick={() => void createOffer(host)}>Générer un nouveau code</button>
          </>
        )}
      </div>
    </div>
  );
}
