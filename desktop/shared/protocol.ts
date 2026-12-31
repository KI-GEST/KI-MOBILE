// Miroir du protocole défini dans core/src/lib.rs (PROTOCOL_VERSION = 1).

export const PROTOCOL_VERSION = 1;

export interface DeviceStatus {
  battery_percent: number;
  storage_used_gb: number;
  storage_total_gb: number;
  wifi_connected: boolean;
  bluetooth_enabled: boolean;
}

export interface NotificationInfo {
  /** Identifiant Android de l'application (ex. `com.android.mms`), utilisé pour le filtrage. */
  package: string;
  app: string;
  title: string;
  body: string;
  timestamp_ms: number;
}

export interface SmsInfo {
  id: number;
  thread_id: number;
  address: string;
  body: string;
  timestamp_ms: number;
  outgoing: boolean;
}

export interface FileOffer {
  id: number;
  name: string;
  size: number;
  mime: string;
  sha256: string;
}

export interface ContactInfo { id: string; name: string; phone: string; }
export interface CalendarEventInfo { id: string; title: string; start_ms: number; end_ms: number; }
export interface PhotoInfo { id: string; name: string; date_ms: number; size: number; thumb?: string; }
export interface FileEntry { path: string; name: string; size: number; is_dir: boolean; }

export const ALLOWED_PC_COMMANDS = [
  "lock",
  "volume_up",
  "volume_down",
  "mute",
  "media_play_pause",
  "media_next",
  "media_prev",
] as const;

export type PcCommandName = (typeof ALLOWED_PC_COMMANDS)[number];

export const ALLOWED_PHONE_COMMANDS = ["ring", "stop_ring", "lock", "unlock"] as const;
export type PhoneCommandName = (typeof ALLOWED_PHONE_COMMANDS)[number];

export type DeviceInfo = {
  device_name: string;
  brand?: string;
  model?: string;
  android_version?: number;
};

export type Message =
  | { type: "hello"; device_name: string; protocol_version: number; brand?: string; model?: string; android_version?: number; android_release?: string; ip_address?: string }
  | { type: "pair"; code: string }
  | { type: "pair_result"; accepted: boolean; token?: string }
  | { type: "resume"; token: string }
  | { type: "resume_result"; accepted: boolean }
  | { type: "ping"; id: number }
  | { type: "pong"; id: number }
  | ({ type: "status" } & DeviceStatus)
  | ({ type: "notification" } & NotificationInfo)
  | { type: "app_source"; package: string; app: string }
  | { type: "notification_filter"; allowed_packages: string[]; notification_all?: boolean }
  | { type: "sms_sync"; enabled: boolean }
  | { type: "sms_history"; messages: SmsInfo[] }
  | ({ type: "sms_message" } & SmsInfo)
  | { type: "sms_send"; id: number; address: string; body: string }
  | { type: "sms_result"; id: number; ok: boolean; error?: string }
  | ({ type: "file_offer" } & FileOffer)
  | { type: "file_accept"; id: number; accepted: boolean }
  | { type: "file_chunk"; id: number; seq: number; data: string }
  | { type: "file_result"; id: number; ok: boolean; error?: string }
  | { type: "file_cancel"; id: number; reason: string }
  | { type: "pc_command"; command: string }
  | { type: "pc_command_result"; command: string; ok: boolean; error?: string }
  | { type: "phone_command"; command: string }
  | { type: "phone_command_result"; command: string; ok: boolean; error?: string }
  | { type: "call_request"; id: number; number: string }
  | { type: "call_result"; id: number; ok: boolean; error?: string }
  | { type: "call_state"; state: string; number?: string }
  | { type: "call_control"; action: string }
  | { type: "contacts_request" }
  | { type: "contacts_list"; items: ContactInfo[] }
  | { type: "contact_add"; name: string; phone: string }
  | { type: "contact_add_result"; ok: boolean; error?: string }
  | { type: "calendar_request" }
  | { type: "calendar_list"; items: CalendarEventInfo[] }
  | { type: "photos_request" }
  | { type: "photos_list"; items: PhotoInfo[] }
  | { type: "photo_request"; id: string }
  | { type: "photo_data"; id: string; mime: string; data: string }
  | { type: "photos_delete"; id: string }
  | { type: "photos_delete_result"; id: string; ok: boolean; error?: string }
  | { type: "capture_request" }
  | { type: "capture_result"; ok: boolean; error?: string; mime?: string; data?: string }
  | { type: "files_request" }
  | { type: "files_list"; items: FileEntry[] }
  | { type: "files_delete"; path: string }
  | { type: "files_delete_result"; ok: boolean; error?: string };
