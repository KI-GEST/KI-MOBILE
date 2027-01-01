import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";

type Status = "loading" | "ready" | "error";
type Mode = "wifi" | "bluetooth" | "usb";

/** Affiche l'appairage Wi-Fi/LAN (QR code), Bluetooth RFCOMM ou USB (ADB). */
export function PairingDialog({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<Mode>("wifi");
  const [offer, setOffer] = useState<PairingOfferView | null>(null);
  const [qrSrc, setQrSrc] = useState("");
  const [btOffer, setBtOffer] = useState<BluetoothOfferView | null>(null);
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

  async function createBluetoothOffer() {
    setStatus("loading");
    setError("");
    setBtOffer(null);
    try {
      const next = await window.kimobile?.pairing.bluetoothPrepare();
      if (!next) throw new Error("Fonction disponible uniquement dans l'application de bureau");
      setBtOffer(next);
      setStatus("ready");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    }
  }

  function switchMode(next: Mode) {
    setMode(next);
    setError("");
    if (next === "bluetooth") {
      setStatus("loading");
      void createBluetoothOffer();
    } else if (next === "wifi") {
      setStatus("loading");
      void createOffer();
    } else {
      // "usb" : panneau d'instructions, pas d'offre
      setStatus("ready");
    }
  }

  useEffect(() => {
    void createOffer();
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const activeExpiry = mode === "bluetooth" ? btOffer?.expiresAtMs : offer?.expiresAtMs;
  const remaining = activeExpiry ? Math.max(0, Math.ceil((activeExpiry - now) / 1000)) : 0;
  const expired = activeExpiry !== undefined && remaining === 0;

  return createPortal(
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="pairing-title">
      <div className="dialog" style={{ width: "min(520px, 100%)" }}>
        <div className="card-head">
          <h2 id="pairing-title">Appairer un téléphone</h2>
          <button className="btn right" onClick={onClose}>Fermer</button>
        </div>

        <div className="actions-row" style={{ gap: 8 }}>
          <button
            className={`btn ${mode === "wifi" ? "primary" : ""}`}
            onClick={() => switchMode("wifi")}
          >
            Wi-Fi / LAN (QR code)
          </button>
          <button
            className={`btn ${mode === "bluetooth" ? "primary" : ""}`}
            onClick={() => switchMode("bluetooth")}
          >
            Bluetooth
          </button>
          <button
            className={`btn ${mode === "usb" ? "primary" : ""}`}
            onClick={() => switchMode("usb")}
          >
            USB (ADB)
          </button>
        </div>

        {status === "loading" && <p className="muted">Préparation du code…</p>}
        {status === "error" && <p className="error">{error}</p>}

        {mode === "wifi" && offer && (
          <div style={{ marginBottom: 4 }}>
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

        {mode === "wifi" && status === "ready" && offer && (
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

        {mode === "bluetooth" && status === "ready" && btOffer && (
          <>
            <p>
              Aucun Wi-Fi ni USB : le téléphone se connecte au PC par <strong>Bluetooth RFCOMM</strong>.
            </p>
            <div className="kv"><span>Adresse MAC du PC</span><strong className="code">{btOffer.mac}</strong></div>
            <div className="kv"><span>Canal RFCOMM</span><strong>{btOffer.channel}</strong></div>
            <div className="kv"><span>Code d’appairage</span><strong className="code">{btOffer.code}</strong></div>
            <p className="muted small">
              1. Si Android demande un jumelage, choisissez <strong>« Jumeler »</strong> (pas « Connecter » : les réglages Bluetooth du téléphone essaient l’audio et affichent « Connexion impossible » sur un PC Windows, c’est normal).<br />
              2. Dans KI-MOBILE sur le téléphone, touchez « Appairer via Bluetooth » et saisissez l’adresse MAC, le code ci-dessus et le canal si la détection automatique échoue.
            </p>
            <p className={expired ? "error" : "muted"}>
              {expired ? "Code expiré" : `Valable encore ${remaining} s`}
            </p>
            <div className="actions-row">
              <button className="btn" onClick={() => void createBluetoothOffer()}>Nouveau code</button>
              <button className="btn" onClick={() => void window.kimobile?.pairing.bluetoothStop()}>Arrêter l’écoute Bluetooth</button>
            </div>
          </>
        )}

        {mode === "usb" && (
          <div>
            <p><strong>Connexion via USB (ADB)</strong></p>
            <ol className="muted">
              <li>Branchez le téléphone en USB et activez le débogage USB (Paramètres → À propos → Débogage USB).</li>
              <li>Sur le téléphone, ouvrez « Jumeler pour le débogage » et notez le code à 6 chiffres.</li>
              <li>Sur le PC, ouvrez la page Accueil → « Configuration ADB » : saisissez l’IP du téléphone et le code ADB à 6 chiffres, puis « Associer (pair) » puis « Connecter ADB ».</li>
            </ol>
            <p className="muted small">Aucun Wi-Fi ni Bluetooth : la liaison passe par USB (ADB).</p>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
