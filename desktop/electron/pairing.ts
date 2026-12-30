// Logique d'appairage côté PC. Miroir de core/src/pairing.rs (même format d'URI).
import { networkInterfaces } from "os";
import { randomInt, timingSafeEqual } from "crypto";

export const PAIRING_PORT = 8765;
export const PAIRING_PROTOCOL_VERSION = 1;
export const PAIRING_SCHEME = "kimobile://pair";
/** Durée de validité d'une offre : 2 minutes. */
export const PAIRING_TTL_MS = 120_000;

export interface PairingOffer {
  host: string;
  port: number;
  code: string;
  expiresAtMs: number;
  certFingerprint: string;
}

function scoreIPv4(ip: string): number {
  const parts = ip.split(".").map(Number);
  const [a, b] = parts;
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return -1;
  if (a === 169 && b === 254) return 0; // lien local
  if (a === 100 && b >= 64 && b <= 127) return 1; // Tailscale/CGNAT, souvent non joignable depuis le Wi-Fi local
  if (a === 192 && b === 168) return 4; // LAN/hotspot classique
  if (a === 10) return 3;
  if (a === 172 && b >= 16 && b <= 31) return 3;
  return 2;
}

/** IPv4 privée la plus probable pour un téléphone sur le même réseau local. */
export function lanIPv4(): string | null {
  return lanIPv4Candidates()[0]?.address ?? null;
}

export interface LanAddress { address: string; name: string; score: number; }

/** Toutes les IPv4 utilisables, triées du plus probable au moins probable. */
export function lanIPv4Candidates(): LanAddress[] {
  const out: LanAddress[] = [];
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    for (const addr of addresses ?? []) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      out.push({ address: addr.address, name, score: scoreIPv4(addr.address) });
    }
  }
  out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name) || a.address.localeCompare(b.address));
  return out;
}

/** Code à 6 chiffres tiré d'une source cryptographique. */
export function generatePairingCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function createOffer(host: string, port: number, certFingerprint: string, now = Date.now()): PairingOffer {
  return {
    host,
    port,
    code: generatePairingCode(),
    expiresAtMs: now + PAIRING_TTL_MS,
    certFingerprint: certFingerprint.toLowerCase(),
  };
}

export function buildPairingUri(offer: PairingOffer): string {
  const params = new URLSearchParams({
    v: String(PAIRING_PROTOCOL_VERSION),
    host: offer.host,
    port: String(offer.port),
    code: offer.code,
    exp: String(offer.expiresAtMs),
    fp: offer.certFingerprint,
  });
  return `${PAIRING_SCHEME}?${params.toString()}`;
}

/** Lit et valide un URI d'appairage. Lève une Error décrivant le problème. */
export function parsePairingUri(uri: string): PairingOffer {
  const sep = uri.indexOf("?");
  if (sep < 0 || uri.slice(0, sep) !== PAIRING_SCHEME) throw new Error("QR code non reconnu");
  const params = new URLSearchParams(uri.slice(sep + 1));

  if (!params.get("v")) throw new Error("champ manquant : v");
  const version = Number(params.get("v"));
  if (version !== PAIRING_PROTOCOL_VERSION) {
    throw new Error(`version de protocole non prise en charge : ${version}`);
  }

  const host = params.get("host") ?? "";
  if (!/^[A-Za-z0-9.-]+$/.test(host)) throw new Error("valeur invalide : host");

  const port = Number(params.get("port"));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("valeur invalide : port");

  const code = params.get("code") ?? "";
  if (!/^\d{6}$/.test(code)) throw new Error("valeur invalide : code");

  const expiresAtMs = Number(params.get("exp"));
  if (!Number.isFinite(expiresAtMs)) throw new Error("valeur invalide : exp");

  const fp = (params.get("fp") ?? "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(fp)) throw new Error("valeur invalide : fp");

  return { host, port, code, expiresAtMs, certFingerprint: fp };
}

/** Vérifie un code reçu : refusé si l'offre est expirée ou si le code diffère. */
export function checkCode(offer: PairingOffer, submitted: string, now = Date.now()): boolean {
  if (now >= offer.expiresAtMs) return false;
  const expected = Buffer.from(offer.code);
  const given = Buffer.from(submitted);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
