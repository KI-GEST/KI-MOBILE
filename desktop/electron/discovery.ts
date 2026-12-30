// Annonce du PC sur le réseau local (DNS-SD, service _kimobile._tcp).
// La découverte ne fait que retrouver l'adresse : l'identité reste garantie par l'empreinte du certificat.
import { Bonjour, Service } from "bonjour-service";

export const SERVICE_TYPE = "kimobile";
export const SERVICE_NAME = "KI-MOBILE PC";

export interface Advertisement {
  name: string;
  type: string;
  port: number;
  txt: { v: string; fp: string };
}

/** Options d'annonce : le téléphone compare `fp` à l'empreinte mémorisée avant de se connecter. */
export function buildAdvertisement(port: number, certFingerprint: string): Advertisement {
  return {
    name: SERVICE_NAME,
    type: SERVICE_TYPE,
    port,
    txt: { v: "1", fp: certFingerprint.toLowerCase() },
  };
}

export class PcAdvertiser {
  private bonjour: Bonjour | null = null;
  private service: Service | null = null;

  start(port: number, certFingerprint: string): void {
    this.stop();
    this.bonjour = new Bonjour();
    this.service = this.bonjour.publish(buildAdvertisement(port, certFingerprint));
  }

  stop(): void {
    this.service?.stop?.();
    this.bonjour?.destroy();
    this.service = null;
    this.bonjour = null;
  }
}
