// Annonce du PC et détection de l'APK sur le réseau local (DNS-SD / mDNS).
// La découverte ne fait que retrouver l'adresse : l'identité reste garantie par l'empreinte du certificat.
import { Bonjour, Browser, Service } from "bonjour-service";

export const SERVICE_TYPE = "kimobile";
export const PHONE_SERVICE_TYPE = "kimobile-phone";
export const SERVICE_NAME = "KI-MOBILE PC";

export interface PairingOfferHint {
  code: string;
  expiresAtMs: number;
}

export interface Advertisement {
  name: string;
  type: string;
  port: number;
  txt: Record<string, string>;
}

export interface PhonePresence {
  name: string;
  host: string;
  port: number;
  txt: Record<string, string>;
}

/** Options d'annonce : le téléphone compare `fp` à l'empreinte mémorisée avant de se connecter.
 *  Lorsqu'une offre d'appairage locale est active, `code` / `exp` permettent l'appairage auto
 *  uniquement sur le réseau local (mDNS), sans rescanner le QR code. */
export function buildAdvertisement(
  port: number,
  certFingerprint: string,
  offer?: PairingOfferHint | null,
): Advertisement {
  const txt: Record<string, string> = { v: "1", fp: certFingerprint.toLowerCase() };
  if (offer && offer.expiresAtMs > Date.now() && /^\d{6}$/.test(offer.code)) {
    txt.code = offer.code;
    txt.exp = String(offer.expiresAtMs);
  }
  return { name: SERVICE_NAME, type: SERVICE_TYPE, port, txt };
}

function normalizeTxt(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string") out[key] = value;
    else if (Buffer.isBuffer(value)) out[key] = value.toString("utf8");
    else if (typeof value === "number") out[key] = String(value);
  }
  return out;
}

export class PcAdvertiser {
  private bonjour: Bonjour | null = null;
  private service: Service | null = null;
  private phoneBrowser: Browser | null = null;
  private refreshTimer: NodeJS.Timeout | null = null;
  private phones = new Map<string, PhonePresence>();
  private onChange: ((phones: PhonePresence[]) => void) | null = null;
  private port = 8765;
  private fingerprint = "";
  private offer: PairingOfferHint | null = null;

  start(port: number, certFingerprint: string, offer?: PairingOfferHint | null): void {
    this.port = port;
    this.fingerprint = certFingerprint;
    this.offer = offer ?? null;
    this.stop();
    this.bonjour = new Bonjour();
    this.service = this.bonjour.publish(buildAdvertisement(port, certFingerprint, this.offer));
    if (this.onChange) this.watchPhones();
  }

  /** Met à jour l'offre locale annoncée (appairage automatique) et la relance. */
  setOffer(offer: PairingOfferHint | null): void {
    this.offer = offer;
    if (!this.bonjour || !this.service) return;
    try {
      this.service.stop?.();
    } catch {
      // Service déjà arrêté.
    }
    this.service = this.bonjour.publish(buildAdvertisement(this.port, this.fingerprint, this.offer));
  }

  /** Surveille la présence de l'APK Android (`_kimobile-phone._tcp`). */
  watchPhones(onChange?: (phones: PhonePresence[]) => void): void {
    if (onChange) this.onChange = onChange;
    if (!this.bonjour || this.phoneBrowser) return;
    this.phoneBrowser = this.bonjour.find({ type: PHONE_SERVICE_TYPE });
    const collect = () => {
      const list = this.phoneBrowser?.services ?? [];
      const next = new Map<string, PhonePresence>();
      for (const s of list) {
        const host = s.addresses?.find((a) => a.includes(".")) ?? s.referer?.address;
        if (!host) continue;
        next.set(s.fqdn, { name: s.name, host, port: s.port, txt: normalizeTxt(s.txt) });
      }
      this.phones = next;
      this.onChange?.([...next.values()]);
    };
    this.phoneBrowser.on("up", collect);
    this.phoneBrowser.on("down", collect);
    this.phoneBrowser.on("txt-update", collect);
    this.refreshTimer = setInterval(() => {
      this.phoneBrowser?.update();
      collect();
    }, 4_000);
    this.refreshTimer.unref?.();
    collect();
  }

  currentPhones(): PhonePresence[] {
    return [...this.phones.values()];
  }

  stop(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
    try {
      this.phoneBrowser?.stop();
    } catch {
      // Navigateur déjà arrêté.
    }
    this.phoneBrowser = null;
    try {
      this.service?.stop?.();
    } catch {
      // Service déjà arrêté.
    }
    this.service = null;
    this.bonjour?.destroy();
    this.bonjour = null;
    this.phones.clear();
  }
}
