// Serveur WebSocket TLS (wss) : appairage du téléphone, reconnexions par jeton, réception de son état.
import * as fs from "fs";
import * as path from "path";
import * as https from "https";
import * as http from "http";
import { createHash, randomBytes } from "crypto";
import { WebSocketServer, WebSocket, RawData } from "ws";
import { PairingOffer, PAIRING_PROTOCOL_VERSION, checkCode } from "./pairing";

/** Nombre de codes faux acceptés avant d'annuler l'offre. */
export const MAX_ATTEMPTS = 3;
export const PHONE_NAME = "Téléphone Android";
/** Intervalle entre deux mesures de latence sur une session ouverte. */
export const PING_INTERVAL_MS = 5_000;
/** Limites de transfert de fichiers (25 Mio, blocs de 32 Kio). */
export const MAX_FILE_SIZE = 25 * 1024 * 1024;
export const FILE_CHUNK_SIZE = 32 * 1024;
export const MAX_FILE_NAME = 120;

/** État du téléphone, tel qu'envoyé par le message `status` du protocole. */
export interface DeviceStatus {
  battery_percent: number;
  storage_used_gb: number;
  storage_total_gb: number;
  wifi_connected: boolean;
  bluetooth_enabled: boolean;
}

/** Appareil de confiance. Seul le hash du jeton est stocké, jamais le jeton lui-même. */
export interface TrustedDevice {
  id: string;
  name: string;
  brand?: string;
  model?: string;
  androidVersion?: number;
  androidRelease?: string;
  ip_address?: string;
  tokenHash: string;
  pairedAt: number;
}

export interface ContactInfo { id: string; name: string; phone: string; }
export interface CalendarEventInfo { id: string; title: string; start_ms: number; end_ms: number; }
export interface PhotoInfo { id: string; name: string; date_ms: number; size: number; thumb?: string; }
export interface CaptureResult { ok: boolean; error?: string; mime?: string; data?: string; }
export interface LocationResult { id: number; lat: number; lon: number; accuracy_m: number; provider: string; timestamp_ms: number; }
export interface LocationError { id: number; error: string; }
/** Un fichier ou dossier présent sur le téléphone (métadonnées, sans contenu). */
export interface FileEntry { path: string; name: string; size: number; is_dir: boolean; }
export interface DeviceIdentity { deviceName: string; brand?: string; model?: string; androidVersion?: number; androidRelease?: string; ip_address?: string; }

export interface PairingServerOptions {
  port: number;
  cert: string;
  key: string;
  /** Fichier JSON où sont mémorisés les appareils de confiance. Sans lui, ils sont perdus au redémarrage. */
  devicesFile?: string;
  onPaired?: () => void;
  onDeviceInfo?: (info: DeviceIdentity) => void;
  onStatus?: (status: DeviceStatus) => void;
  onNotification?: (notification: PhoneNotification) => void;
  onAppSource?: (source: PhoneAppSource) => void;
  onSessionChange?: (connected: boolean) => void;
  /** Aller-retour mesuré par ping/pong, en millisecondes. */
  onLatency?: (latencyMs: number) => void;
  /** Intervalle de mesure, personnalisable pour les tests. */
  pingIntervalMs?: number;
  onSms?: (message: SmsInfo) => void;
  onSmsResult?: (result: SmsResult) => void;
  onFileOffer?: (offer: FileOffer) => void;
  onFileReceived?: (file: ReceivedFile) => void;
  onFileResult?: (result: FileResult) => void;
  onFileCancelled?: (info: { id: number; reason: string }) => void;
  onFileProgress?: (progress: FileProgress) => void;
  onPcCommand?: (command: string, reply: (ok: boolean, error?: string) => void) => void;
  onPhoneResult?: (result: { command: string; ok: boolean; error?: string }) => void;
  onContacts?: (items: ContactInfo[]) => void;
  onContactAddResult?: (result: { ok: boolean; error?: string }) => void;
  onCalendar?: (items: CalendarEventInfo[]) => void;
  onPhotos?: (items: PhotoInfo[]) => void;
  onPhotoData?: (data: { id: string; mime: string; data: string }) => void;
  onPhotosDeleteResult?: (result: { id: string; ok: boolean; error?: string }) => void;
  onCallResult?: (result: { id: number; ok: boolean; error?: string }) => void;
  onCallState?: (state: { state: string; number?: string }) => void;
  onCaptureResult?: (result: CaptureResult) => void;
  onFilesList?: (items: FileEntry[]) => void;
  onFilesDeleteResult?: (result: { ok: boolean; error?: string }) => void;
  onLocationResult?: (result: LocationResult) => void;
  onLocationError?: (result: LocationError) => void;
}

/** Notification du téléphone transférée au PC. Les champs sont bornés côté PC. */
export interface PhoneAppSource {
  package: string;
  app: string;
}

export interface PhoneNotification {
  package: string;
  app: string;
  title: string;
  body: string;
  timestamp_ms: number;
}

/** Un SMS reçu ou envoyé, tel que transmis par le téléphone. */
export interface SmsInfo {
  id: number;
  thread_id: number;
  address: string;
  body: string;
  timestamp_ms: number;
  outgoing: boolean;
}

export interface SmsResult {
  id: number;
  ok: boolean;
  error?: string;
}

export interface FileOffer {
  id: number;
  name: string;
  size: number;
  mime: string;
  sha256: string;
}

export interface FileResult {
  id: number;
  ok: boolean;
  error?: string;
}

export interface ReceivedFile extends FileOffer {
  data: Buffer;
}

export interface FileProgress {
  id: number;
  received: number;
  total: number;
  direction: "in" | "out";
}

interface OutgoingFile extends FileOffer {
  data: Buffer;
  socket: WebSocket;
}

interface IncomingFile extends FileOffer {
  chunks: Buffer[];
  received: number;
  socket: WebSocket;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Assainit un nom de fichier : retire les chemins et caractères interdits avant toute écriture. */
export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? "";
  const clean = base.replace(/[\x00-\x1f\x7f<>:"|?*]/g, "_").trim().replace(/^\.+/, "");
  return clean.slice(0, MAX_FILE_NAME) || "fichier";
}

export class PairingServer {
  private server: https.Server | null = null;
  private wss: WebSocketServer | null = null;
  /** Relais TCP local (sans TLS) utilisé par le pont Bluetooth RFCOMM. */
  private btServer: http.Server | null = null;
  private offer: PairingOffer | null = null;
  private failures = 0;
  private sessions = new Set<WebSocket>();
  private pingTimers = new Map<WebSocket, ReturnType<typeof setInterval>>();
  private pendingPings = new Map<WebSocket, Map<number, number>>();
  private nextPingId = 1;
  private devices: TrustedDevice[];
  private allowedPackages: string[] = [];
  /** Vrai : le téléphone transfère toutes les notifications, quelles que soient les applications. */
  private notificationsAll = false;
  private smsEnabled = false;
  private outgoing = new Map<number, OutgoingFile>();
  private incoming = new Map<number, IncomingFile>();

  constructor(private readonly options: PairingServerOptions) {
    this.devices = loadDevices(options.devicesFile);
  }

  hasTrustedDevices(): boolean {
    return this.devices.length > 0;
  }

  trustedDevices(): TrustedDevice[] {
    return this.devices.map((d) => ({ ...d }));
  }

  /** Applications autorisées à transférer leurs notifications. Envoyée aux téléphones connectés. */
  setAllowedPackages(packages: string[]): void {
    this.allowedPackages = [...packages];
    this.sessions.forEach((socket) => this.sendFilter(socket));
  }

  /**
   * Quand `enabled` est vrai, le téléphone transfère toutes les notifications,
   * quelles que soient les applications (les apps diffèrent d'un téléphone à l'autre).
   */
  setNotificationsAll(enabled: boolean): void {
    this.notificationsAll = enabled;
    this.sessions.forEach((socket) => this.sendFilter(socket));
  }

  /** Active ou désactive l'accès aux SMS ; la décision est aussi appliquée côté téléphone. */
  setSmsEnabled(enabled: boolean): void {
    this.smsEnabled = enabled;
    this.sessions.forEach((socket) => this.sendSmsSync(socket));
  }

  /** Transmet une demande d'envoi au téléphone connecté. Renvoie `false` si impossible. */
  sendSms(id: number, address: string, body: string): boolean {
    if (!this.smsEnabled || address.length === 0 || address.length > MAX_SMS_ADDRESS ||
        body.length === 0 || body.length > MAX_SMS_BODY) {
      return false;
    }
    const socket = [...this.sessions][0];
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    return reply(socket, { type: "sms_send", id, address, body });
  }

  /** Envoie une commande au téléphone connecté (préparation localisation/verrouillage/sonnerie). */
  sendPhoneCommand(command: string): boolean {
    const socket = this.activeSocket();
    if (!socket) return false;
    return reply(socket, { type: "phone_command", command });
  }

  /** Demande au téléphone de passer un appel vers [number] (numéro déjà normalisé/validé par le processus principal). */
  sendCallRequest(id: number, number: string): boolean {
    if (!/^\+?[\d*#,;]{2,40}$/.test(number) || (number.match(/\d/g)?.length ?? 0) < 3) return false;
    return reply(this.activeSocket(), { type: "call_request", id, number });
  }

  /** Décroche (accept) ou raccroche (end) un appel sur le téléphone. */
  sendCallControl(action: string): boolean {
    if (action !== "accept" && action !== "end") return false;
    return reply(this.activeSocket(), { type: "call_control", action });
  }

  requestContacts(): boolean { return reply(this.activeSocket(), { type: "contacts_request" }); }
  addContact(name: string, phone: string): boolean { return reply(this.activeSocket(), { type: "contact_add", name, phone }); }
  requestCalendar(): boolean { return reply(this.activeSocket(), { type: "calendar_request" }); }
  requestPhotos(): boolean { return reply(this.activeSocket(), { type: "photos_request" }); }
  requestPhoto(id: string): boolean { return reply(this.activeSocket(), { type: "photo_request", id }); }
  deletePhoto(id: string): boolean { return reply(this.activeSocket(), { type: "photos_delete", id }); }
  requestCapture(): boolean { return reply(this.activeSocket(), { type: "capture_request" }); }
  /** Demande une position GPS unique ; renvoie l'identifiant de corrélation ou null. */
  requestLocation(): number | null {
    const id = randomBytes(4).readUInt32BE(0) & 0x7fffffff;
    return reply(this.activeSocket(), { type: "location_request", id }) ? id : null;
  }
  /** Active ou désactive le suivi périodique de position côté téléphone. */
  setLocationWatch(enabled: boolean, intervalSec: number): boolean {
    if (typeof enabled !== "boolean" || !Number.isInteger(intervalSec) || intervalSec < 60 || intervalSec > 3600) return false;
    return reply(this.activeSocket(), { type: "location_watch", enabled, interval_sec: intervalSec });
  }
  requestFiles(): boolean { return reply(this.activeSocket(), { type: "files_request" }); }
  deleteFile(path: string): boolean {
    if (typeof path !== "string" || path.length === 0 || path.length > 500) return false;
    return reply(this.activeSocket(), { type: "files_delete", path });
  }

  private sendSmsSync(socket: WebSocket): void {
    reply(socket, { type: "sms_sync", enabled: this.smsEnabled });
  }

  private activeSocket(): WebSocket | null {
    return [...this.sessions].find((s) => s.readyState === WebSocket.OPEN) ?? null;
  }

  /** Propose un fichier au téléphone ; l'envoi des blocs ne commence qu'après acceptation. */
  sendFile(name: string, data: Buffer, mime = "application/octet-stream"): FileOffer | null {
    const socket = this.activeSocket();
    if (!socket || data.length === 0 || data.length > MAX_FILE_SIZE) return null;
    const id = randomBytes(4).readUInt32BE(0) & 0x7fffffff;
    const safeName = sanitizeFileName(name);
    const safeMime = mime.slice(0, 120) || "application/octet-stream";
    const sha256 = createHash("sha256").update(data).digest("hex");
    const offer: OutgoingFile = { id, name: safeName, size: data.length, mime: safeMime, sha256, data, socket };
    if (!reply(socket, { type: "file_offer", id, name: safeName, size: data.length, mime: safeMime, sha256 })) {
      return null;
    }
    this.outgoing.set(id, offer);
    return { id, name: safeName, size: data.length, mime: safeMime, sha256 };
  }

  /** Accepte ou refuse une proposition envoyée par le téléphone. */
  respondToFile(id: number, accepted: boolean): boolean {
    const transfer = this.incoming.get(id);
    if (!transfer) return false;
    if (!reply(transfer.socket, { type: "file_accept", id, accepted })) return false;
    if (!accepted) {
      this.incoming.delete(id);
      this.options.onFileResult?.({ id, ok: false, error: "refusé sur le PC" });
    }
    return true;
  }

  /** Confirme au téléphone l'écriture (ou l'échec) d'un fichier reçu. */
  completeReceive(id: number, ok: boolean, error?: string): boolean {
    const transfer = this.incoming.get(id);
    if (!transfer) return false;
    this.incoming.delete(id);
    return reply(transfer.socket, {
      type: "file_result",
      id,
      ok,
      ...(error ? { error: error.slice(0, MAX_SMS_BODY) } : {}),
    });
  }

  /** Annule un transfert dans l'un ou l'autre sens. */
  cancelFile(id: number, reason = "annulé"): boolean {
    const socket = this.outgoing.get(id)?.socket ?? this.incoming.get(id)?.socket;
    this.outgoing.delete(id);
    this.incoming.delete(id);
    const safeReason = reason.slice(0, MAX_SMS_BODY);
    this.options.onFileCancelled?.({ id, reason: safeReason });
    this.options.onFileResult?.({ id, ok: false, error: safeReason });
    return socket ? reply(socket, { type: "file_cancel", id, reason: safeReason }) : false;
  }

  private async streamFile(transfer: OutgoingFile): Promise<void> {
    const { socket, data, id } = transfer;
    const count = Math.ceil(data.length / FILE_CHUNK_SIZE);
    for (let seq = 0; seq < count; seq++) {
      if (socket.readyState !== WebSocket.OPEN || this.outgoing.get(id) !== transfer) return;
      const slice = data.subarray(seq * FILE_CHUNK_SIZE, (seq + 1) * FILE_CHUNK_SIZE);
      if (!reply(socket, { type: "file_chunk", id, seq, data: slice.toString("base64") })) return;
      this.options.onFileProgress?.({
        id,
        received: Math.min((seq + 1) * FILE_CHUNK_SIZE, data.length),
        total: data.length,
        direction: "out",
      });
      // Limite la mémoire tampon du socket pour les gros fichiers.
      if (socket.bufferedAmount > 512 * 1024) {
        await new Promise<void>((resolve) => setTimeout(resolve, 5));
      }
    }
  }

  private handleFileChunk(socket: WebSocket, msg: Record<string, unknown>): void {
    const { id, seq, data } = msg;
    if (typeof id !== "number" || typeof seq !== "number" || typeof data !== "string") return;
    const transfer = this.incoming.get(id);
    if (!transfer || transfer.socket !== socket) return;
    if (seq !== transfer.chunks.length || data.length > Math.ceil(FILE_CHUNK_SIZE * 4 / 3) + 8) return;
    let chunk: Buffer;
    try {
      chunk = Buffer.from(data, "base64");
    } catch {
      return;
    }
    if (chunk.length === 0 || chunk.length > FILE_CHUNK_SIZE || transfer.received + chunk.length > transfer.size) return;
    transfer.chunks.push(chunk);
    transfer.received += chunk.length;
    this.options.onFileProgress?.({ id, received: transfer.received, total: transfer.size, direction: "in" });
    if (transfer.chunks.length < Math.ceil(transfer.size / FILE_CHUNK_SIZE) || transfer.received !== transfer.size) {
      return;
    }
    const content = Buffer.concat(transfer.chunks);
    const sha256 = createHash("sha256").update(content).digest("hex");
    if (sha256 !== transfer.sha256) {
      this.incoming.delete(id);
      const error = "empreinte SHA-256 incorrecte";
      reply(socket, { type: "file_result", id, ok: false, error });
      this.options.onFileResult?.({ id, ok: false, error });
      return;
    }
    // L'entrée reste jusqu'à `completeReceive` : l'appelant confirme l'écriture ou l'échec.
    this.options.onFileReceived?.({
      id,
      name: transfer.name,
      mime: transfer.mime,
      size: transfer.size,
      sha256: transfer.sha256,
      data: content,
    });
  }

  /** Remplace l'offre active. Passer `null` ferme l'appairage. */
  setOffer(offer: PairingOffer | null): void {
    this.offer = offer;
    this.failures = 0;
  }

  /** Ferme les sessions ouvertes sans retirer les appareils de confiance. */
  dropSessions(): void {
    this.sessions.forEach((socket) => socket.close());
  }

  /** Retire tous les appareils de confiance et ferme leurs sessions (dissociation). */
  forgetAll(): void {
    this.devices = [];
    this.saveDevices();
    this.dropSessions();
  }

  start(host = "0.0.0.0"): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = https.createServer({ cert: this.options.cert, key: this.options.key });
      const wss = new WebSocketServer({ server });
      wss.on("connection", (socket) => this.handleConnection(socket));
      server.once("error", reject);
      server.listen(this.options.port, host, () => {
        server.off("error", reject);
        this.server = server;
        this.wss = wss;
        resolve();
      });
    });
  }

  /**
   * Relie les octets du pont RFCOMM au même WebSocketServer que wss :
   * le téléphone parle WebSocket en texte clair sur Bluetooth, tout le protocole
   * d'appairage et de session est réutilisé sans duplication.
   */
  startBluetoothRelay(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.btServer?.listening) return resolve();
      if (!this.wss) {
        reject(new Error("Serveur d'appairage non démarré."));
        return;
      }
      const wss = this.wss;
      const server = http.createServer((_req, res) => {
        res.writeHead(426, { "Content-Type": "text/plain" });
        res.end("WebSocket Upgrade requis");
      });
      server.on("upgrade", (req, socket, head) => {
        wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
      });
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", reject);
        this.btServer = server;
        resolve();
      });
    });
  }

  stopBluetoothRelay(): Promise<void> {
    return new Promise((resolve) => {
      const server = this.btServer;
      this.btServer = null;
      if (!server) return resolve();
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      void this.stopBluetoothRelay();
      if (!this.server || !this.wss) return resolve();
      this.pingTimers.forEach((timer) => clearInterval(timer));
      this.pingTimers.clear();
      this.pendingPings.clear();
      this.outgoing.clear();
      this.incoming.clear();
      this.wss.clients.forEach((client) => client.terminate());
      this.wss.close();
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
  }

  private handleConnection(socket: WebSocket): void {
    let paired = false;

    socket.on("message", (raw: RawData) => {
      const msg = parseObject(raw.toString());

      if (paired) {
        this.handleSessionMessage(socket, msg);
        return;
      }

      // Reconnexion d'un appareil déjà appairé.
      if (msg && msg.type === "resume" && typeof msg.token === "string") {
        const tokenHash = hashToken(msg.token);
        const known = this.devices.some((d) => d.tokenHash === tokenHash);
        if (!known) {
          reply(socket, { type: "resume_result", accepted: false });
          socket.close();
          return;
        }
        paired = true;
        this.openSession(socket);
        reply(socket, { type: "resume_result", accepted: true });
        reply(socket, { type: "hello", device_name: "KI-MOBILE PC", protocol_version: PAIRING_PROTOCOL_VERSION });
        this.sendFilter(socket);
        this.sendSmsSync(socket);
        this.options.onSessionChange?.(true);
        return;
      }

      // Premier appairage par code.
      if (!msg || msg.type !== "pair" || typeof msg.code !== "string") {
        reply(socket, { type: "pair_result", accepted: false });
        socket.close();
        return;
      }

      const accepted = this.offer !== null && checkCode(this.offer, msg.code);
      if (!accepted) {
        this.failures += 1;
        if (this.failures >= MAX_ATTEMPTS) this.offer = null;
        reply(socket, { type: "pair_result", accepted: false });
        socket.close();
        return;
      }

      // Code à usage unique : l'offre est consommée dès qu'elle est acceptée.
      const offerHost = this.offer?.host;
      paired = true;
      this.offer = null;
      const token = randomBytes(32).toString("hex");
      this.devices.push({
        id: randomBytes(8).toString("hex"),
        name: PHONE_NAME,
        tokenHash: hashToken(token),
        pairedAt: Date.now(),
        ...(offerHost ? { ip_address: offerHost } : {}),
      });
      this.saveDevices();

      this.openSession(socket);
      reply(socket, { type: "pair_result", accepted: true, token });
      reply(socket, { type: "hello", device_name: "KI-MOBILE PC", protocol_version: PAIRING_PROTOCOL_VERSION });
      this.sendFilter(socket);
      this.sendSmsSync(socket);
      this.options.onPaired?.();
      this.options.onSessionChange?.(true);
    });
  }

  private sendFilter(socket: WebSocket): void {
    reply(socket, { type: "notification_filter", allowed_packages: this.allowedPackages, notification_all: this.notificationsAll });
  }

  private openSession(socket: WebSocket): void {
    this.sessions.add(socket);
    const pending = new Map<number, number>();
    this.pendingPings.set(socket, pending);
    const timer = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return;
      const id = this.nextPingId++;
      pending.set(id, Date.now());
      reply(socket, { type: "ping", id });
    }, this.options.pingIntervalMs ?? PING_INTERVAL_MS);
    timer.unref?.();
    this.pingTimers.set(socket, timer);

    socket.on("close", () => {
      clearInterval(timer);
      this.pingTimers.delete(socket);
      this.pendingPings.delete(socket);
      this.sessions.delete(socket);
      for (const [id, t] of this.outgoing) if (t.socket === socket) this.outgoing.delete(id);
      for (const [id, t] of this.incoming) if (t.socket === socket) this.incoming.delete(id);
      this.options.onSessionChange?.(this.sessions.size > 0);
    });
  }

  private handleSessionMessage(socket: WebSocket, msg: Record<string, unknown> | null): void {
    if (!msg) return;
    if (msg.type === "status") {
      const status = parseStatus(msg);
      if (status) this.options.onStatus?.(status);
    } else if (msg.type === "app_source") {
      const source = parseAppSource(msg);
      if (source) this.options.onAppSource?.(source);
    } else if (msg.type === "notification") {
      const notification = parseNotification(msg);
      // Défense en profondeur : en mode « toutes les notifications », tout est relayé ;
      // sinon le PC ne relaie que les applications explicitement autorisées.
      if (
        notification &&
        (this.notificationsAll || !notification.package || this.allowedPackages.includes(notification.package))
      ) {
        this.options.onNotification?.(notification);
      }
    } else if (msg.type === "pong" && typeof msg.id === "number") {
      const pending = this.pendingPings.get(socket);
      const sentAt = pending?.get(msg.id);
      if (sentAt !== undefined) {
        pending?.delete(msg.id);
        this.options.onLatency?.(Date.now() - sentAt);
      }
    } else if (msg.type === "ping" && typeof msg.id === "number") {
      reply(socket, { type: "pong", id: msg.id });
    } else if (msg.type === "hello" && typeof msg.device_name === "string") {
      const info = {
        deviceName: msg.device_name.slice(0, 120),
        brand: typeof msg.brand === "string" ? msg.brand.slice(0, 80) : undefined,
        model: typeof msg.model === "string" ? msg.model.slice(0, 80) : undefined,
        androidVersion: typeof msg.android_version === "number" ? msg.android_version : undefined,
        androidRelease: typeof msg.android_release === "string" ? msg.android_release.slice(0, 40) : undefined,
        ip_address: typeof msg.ip_address === "string" ? msg.ip_address.slice(0, 45) : undefined,
      };
      const last = this.devices[this.devices.length - 1];
      if (last) {
        last.name = info.deviceName;
        if (info.brand) last.brand = info.brand;
        if (info.model) last.model = info.model;
        if (info.androidVersion) last.androidVersion = info.androidVersion;
        if (info.androidRelease) last.androidRelease = info.androidRelease;
        if (info.ip_address) last.ip_address = info.ip_address;
        this.saveDevices();
      }
      this.options.onDeviceInfo?.(info);
    } else if (this.smsEnabled && msg.type === "sms_history" && Array.isArray(msg.messages)) {
      // Un historique trop volumineux est tronqué pour rester borné.
      for (const raw of msg.messages.slice(0, MAX_SMS_HISTORY)) {
        const sms = parseSms(raw);
        if (sms) this.options.onSms?.(sms);
      }
    } else if (this.smsEnabled && msg.type === "sms_message") {
      const sms = parseSms(msg);
      if (sms) this.options.onSms?.(sms);
    } else if (msg.type === "sms_result" && typeof msg.id === "number" && typeof msg.ok === "boolean") {
      this.options.onSmsResult?.({
        id: msg.id,
        ok: msg.ok,
        error: typeof msg.error === "string" ? msg.error.slice(0, MAX_SMS_BODY) : undefined,
      });
    } else if (msg.type === "file_offer") {
      const offer = parseFileOffer(msg);
      if (offer && !this.incoming.has(offer.id) && !this.outgoing.has(offer.id)) {
        this.incoming.set(offer.id, { ...offer, chunks: [], received: 0, socket });
        this.options.onFileOffer?.(offer);
      }
    } else if (msg.type === "file_accept" && typeof msg.id === "number" && typeof msg.accepted === "boolean") {
      const transfer = this.outgoing.get(msg.id);
      if (transfer && transfer.socket === socket) {
        if (!msg.accepted) {
          this.outgoing.delete(msg.id);
          this.options.onFileResult?.({ id: msg.id, ok: false, error: "refusé par le téléphone" });
        } else {
          void this.streamFile(transfer);
        }
      }
    } else if (msg.type === "file_chunk") {
      this.handleFileChunk(socket, msg);
    } else if (msg.type === "file_result" && typeof msg.id === "number" && typeof msg.ok === "boolean") {
      this.outgoing.delete(msg.id);
      this.options.onFileResult?.({
        id: msg.id,
        ok: msg.ok,
        error: typeof msg.error === "string" ? msg.error.slice(0, MAX_SMS_BODY) : undefined,
      });
    } else if (msg.type === "file_cancel" && typeof msg.id === "number") {
      const reason = typeof msg.reason === "string" ? msg.reason.slice(0, MAX_SMS_BODY) : "annulé";
      if (this.outgoing.delete(msg.id) || this.incoming.delete(msg.id)) {
        this.options.onFileCancelled?.({ id: msg.id, reason });
        this.options.onFileResult?.({ id: msg.id, ok: false, error: reason });
      }
    } else if (msg.type === "contacts_list" && Array.isArray(msg.items)) {
      this.options.onContacts?.(msg.items.filter(isObject).map((i) => ({
        id: String(i.id ?? ""),
        name: String(i.name ?? "").slice(0, 200),
        phone: String(i.phone ?? "").slice(0, 60),
      })).slice(0, 2000));
    } else if (msg.type === "calendar_list" && Array.isArray(msg.items)) {
      this.options.onCalendar?.(msg.items.filter(isObject).map((i) => ({
        id: String(i.id ?? ""),
        title: String(i.title ?? "").slice(0, 200),
        start_ms: typeof i.start_ms === "number" ? i.start_ms : 0,
        end_ms: typeof i.end_ms === "number" ? i.end_ms : 0,
      })).slice(0, 2000));
    } else if (msg.type === "contact_add_result") {
      this.options.onContactAddResult?.({ ok: msg.ok === true, error: typeof msg.error === "string" ? msg.error : undefined });
    } else if (msg.type === "photos_list" && Array.isArray(msg.items)) {
      this.options.onPhotos?.(msg.items.filter(isObject).map((i) => ({
        id: String(i.id ?? ""),
        name: String(i.name ?? "").slice(0, 200),
        date_ms: typeof i.date_ms === "number" ? i.date_ms : 0,
        size: typeof i.size === "number" ? i.size : 0,
        thumb: typeof i.thumb === "string" && i.thumb.length < 500000 ? i.thumb : undefined,
      })).slice(0, 200));
    } else if (msg.type === "photo_data" && typeof msg.id === "string" && typeof msg.data === "string") {
      this.options.onPhotoData?.({
        id: msg.id,
        mime: typeof msg.mime === "string" ? msg.mime.slice(0, 80) : "image/png",
        data: msg.data,
      });
    } else if (msg.type === "photos_delete_result" && typeof msg.id === "string" && typeof msg.ok === "boolean") {
      this.options.onPhotosDeleteResult?.({
        id: msg.id,
        ok: msg.ok,
        error: typeof msg.error === "string" ? msg.error.slice(0, MAX_SMS_BODY) : undefined,
      });
    } else if (msg.type === "files_list" && Array.isArray(msg.items)) {
      this.options.onFilesList?.(msg.items.filter(isObject).map(parseFileEntry).filter((x): x is FileEntry => x !== null).slice(0, 500));
    } else if (msg.type === "files_delete_result" && typeof msg.ok === "boolean") {
      this.options.onFilesDeleteResult?.({
        ok: msg.ok,
        error: typeof msg.error === "string" ? msg.error.slice(0, MAX_SMS_BODY) : undefined,
      });
    } else if (msg.type === "call_result" && typeof msg.id === "number") {
      this.options.onCallResult?.({
        id: msg.id,
        ok: msg.ok === true,
        error: typeof msg.error === "string" ? msg.error.slice(0, 300) : undefined,
      });
    } else if (msg.type === "call_state" && typeof msg.state === "string") {
      this.options.onCallState?.({
        state: ["ringing", "offhook", "idle"].includes(msg.state) ? msg.state : "idle",
        number: typeof msg.number === "string" && msg.number ? msg.number.slice(0, 40) : undefined,
      });
    } else if (msg.type === "capture_result") {
      this.options.onCaptureResult?.({
        ok: msg.ok === true,
        error: typeof msg.error === "string" ? msg.error.slice(0, MAX_SMS_BODY) : undefined,
        mime: typeof msg.mime === "string" ? msg.mime.slice(0, 80) : undefined,
        data: typeof msg.data === "string" ? msg.data.slice(0, 2_000_000) : undefined,
      });
    } else if (msg.type === "pc_command" && typeof msg.command === "string") {
      const command = msg.command;
      this.options.onPcCommand?.(command, (ok, error) => {
        reply(socket, {
          type: "pc_command_result",
          command,
          ok,
          ...(error ? { error: error.slice(0, MAX_SMS_BODY) } : {}),
        });
      });
    } else if (msg.type === "phone_command_result" && typeof msg.command === "string") {
      this.options.onPhoneResult?.({
        command: msg.command,
        ok: msg.ok === true,
        error: typeof msg.error === "string" ? msg.error.slice(0, 300) : undefined,
      });
    } else if (msg.type === "location_result" && typeof msg.id === "number" &&
        typeof msg.lat === "number" && Number.isFinite(msg.lat) && Math.abs(msg.lat) <= 90 &&
        typeof msg.lon === "number" && Number.isFinite(msg.lon) && Math.abs(msg.lon) <= 180) {
      this.options.onLocationResult?.({
        id: msg.id,
        lat: msg.lat,
        lon: msg.lon,
        accuracy_m: typeof msg.accuracy_m === "number" && msg.accuracy_m >= 0 ? Math.min(msg.accuracy_m, 100_000) : 0,
        provider: typeof msg.provider === "string" ? msg.provider.slice(0, 40) : "gps",
        timestamp_ms: typeof msg.timestamp_ms === "number" && Number.isFinite(msg.timestamp_ms) ? msg.timestamp_ms : Date.now(),
      });
    } else if (msg.type === "location_error" && typeof msg.id === "number") {
      this.options.onLocationError?.({
        id: msg.id,
        error: typeof msg.error === "string" ? msg.error.slice(0, 300) : "Localisation impossible",
      });
    }
  }

  private saveDevices(): void {
    const file = this.options.devicesFile;
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(this.devices, null, 2), { mode: 0o600 });
    } catch (err) {
      console.error("Impossible d'enregistrer les appareils appairés :", err);
    }
  }
}

function loadDevices(file?: string): TrustedDevice[] {
  if (!file || !fs.existsSync(file)) return [];
  try {
    const data: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(data)) return [];
    return data.filter(
      (d): d is TrustedDevice =>
        typeof d === "object" && d !== null &&
        typeof (d as TrustedDevice).id === "string" &&
        typeof (d as TrustedDevice).name === "string" &&
        typeof (d as TrustedDevice).tokenHash === "string" &&
        typeof (d as TrustedDevice).pairedAt === "number",
    );
  } catch {
    return [];
  }
}

function reply(socket: WebSocket | null | undefined, message: Record<string, unknown>): boolean {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(message));
  return true;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseObject(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Valide un message `status` ; renvoie `null` s'il est incomplet ou hors bornes. */
function parseStatus(msg: Record<string, unknown>): DeviceStatus | null {
  const { battery_percent, storage_used_gb, storage_total_gb, wifi_connected, bluetooth_enabled } = msg;
  if (
    typeof battery_percent !== "number" || battery_percent < 0 || battery_percent > 100 ||
    typeof storage_used_gb !== "number" || typeof storage_total_gb !== "number" ||
    typeof wifi_connected !== "boolean" || typeof bluetooth_enabled !== "boolean"
  ) {
    return null;
  }
  return { battery_percent, storage_used_gb, storage_total_gb, wifi_connected, bluetooth_enabled };
}

const MAX_PACKAGE = 200;
const MAX_APP = 80;
const MAX_TITLE = 200;
const MAX_BODY = 500;

/** Valide une notification ; les textes trop longs sont tronqués. */
function parseNotification(msg: Record<string, unknown>): PhoneNotification | null {
  const { package: pkg, app, title, body, timestamp_ms } = msg;
  if (typeof app !== "string" || typeof title !== "string" || typeof body !== "string" || typeof timestamp_ms !== "number") {
    return null;
  }
  return {
    package: typeof pkg === "string" ? pkg.slice(0, MAX_PACKAGE) : "",
    app: app.slice(0, MAX_APP),
    title: title.slice(0, MAX_TITLE),
    body: body.slice(0, MAX_BODY),
    timestamp_ms,
  };
}

/** Valide la source d'une notification (application seulement, sans contenu). */
function parseAppSource(msg: Record<string, unknown>): PhoneAppSource | null {
  const { package: pkg, app } = msg;
  if (typeof pkg !== "string" || typeof app !== "string" || pkg.length === 0) return null;
  return { package: pkg.slice(0, MAX_PACKAGE), app: app.slice(0, MAX_APP) };
}

const MAX_SMS_HISTORY = 200;
const MAX_SMS_ADDRESS = 64;
const MAX_SMS_BODY = 1_000;

/** Valide un SMS ; les champs texte sont bornés côté PC. */
function parseSms(value: unknown): SmsInfo | null {
  if (typeof value !== "object" || value === null) return null;
  const msg = value as Record<string, unknown>;
  if (
    typeof msg.id !== "number" || !Number.isFinite(msg.id) ||
    typeof msg.thread_id !== "number" || !Number.isFinite(msg.thread_id) ||
    typeof msg.address !== "string" || typeof msg.body !== "string" ||
    typeof msg.timestamp_ms !== "number" || !Number.isFinite(msg.timestamp_ms) ||
    typeof msg.outgoing !== "boolean"
  ) {
    return null;
  }
  return {
    id: msg.id,
    thread_id: msg.thread_id,
    address: msg.address.slice(0, MAX_SMS_ADDRESS),
    body: msg.body.slice(0, MAX_SMS_BODY),
    timestamp_ms: msg.timestamp_ms,
    outgoing: msg.outgoing,
  };
}

/** Valide une entrée de fichier/dossier (métadonnées) transmise par le téléphone. */
function parseFileEntry(value: unknown): FileEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const msg = value as Record<string, unknown>;
  if (typeof msg.path !== "string" || typeof msg.name !== "string" || typeof msg.size !== "number") return null;
  return {
    path: msg.path.slice(0, 500),
    name: msg.name.slice(0, 200),
    size: msg.size,
    is_dir: msg.is_dir === true,
  };
}

/** Valide une proposition de fichier : taille bornée, nom assaini et empreinte SHA-256 hexadécimale. */
function parseFileOffer(msg: Record<string, unknown>): FileOffer | null {
  const { id, name, size, mime, sha256 } = msg;
  if (
    typeof id !== "number" || !Number.isInteger(id) || id < 0 ||
    typeof name !== "string" || typeof size !== "number" || !Number.isInteger(size) ||
    size <= 0 || size > MAX_FILE_SIZE ||
    typeof sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(sha256)
  ) {
    return null;
  }
  return {
    id,
    name: sanitizeFileName(name),
    size,
    mime: typeof mime === "string" ? mime.slice(0, 120) : "application/octet-stream",
    sha256: sha256.toLowerCase(),
  };
}
