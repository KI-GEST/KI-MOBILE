// Certificat TLS auto-signé du PC, créé au premier lancement.
// Le téléphone épingle son empreinte SHA-256, transmise dans le QR code.
import * as forge from "node-forge";
import { createHash, randomBytes } from "crypto";
import * as fs from "fs";
import * as path from "path";

export interface TlsIdentity {
  cert: string;
  key: string;
  fingerprint: string;
}

export function fingerprintOfPem(certPem: string): string {
  const cert = forge.pki.certificateFromPem(certPem);
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  return createHash("sha256").update(Buffer.from(der, "binary")).digest("hex");
}

export function loadOrCreateIdentity(dir: string): TlsIdentity {
  const certPath = path.join(dir, "pairing-cert.pem");
  const keyPath = path.join(dir, "pairing-key.pem");

  if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
    fs.mkdirSync(dir, { recursive: true });
    const keys = forge.pki.rsa.generateKeyPair(2048);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = "01" + randomBytes(15).toString("hex");
    cert.validity.notBefore = new Date();
    cert.validity.notAfter = new Date();
    cert.validity.notAfter.setFullYear(cert.validity.notAfter.getFullYear() + 10);
    const attrs = [{ name: "commonName", value: "KI-MOBILE PC" }];
    cert.setSubject(attrs);
    cert.setIssuer(attrs);
    cert.setExtensions([
      { name: "basicConstraints", cA: false },
      { name: "keyUsage", digitalSignature: true, keyEncipherment: true },
      { name: "extKeyUsage", serverAuth: true },
    ]);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    fs.writeFileSync(certPath, forge.pki.certificateToPem(cert));
    fs.writeFileSync(keyPath, forge.pki.privateKeyToPem(keys.privateKey), { mode: 0o600 });
  }

  const certPem = fs.readFileSync(certPath, "utf8");
  return {
    cert: certPem,
    key: fs.readFileSync(keyPath, "utf8"),
    fingerprint: fingerprintOfPem(certPem),
  };
}
