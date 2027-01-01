interface PairingHostView {
  address: string;
  name: string;
  score: number;
}

interface PairingOfferView {
  uri: string;
  code: string;
  expiresAtMs: number;
  host: string;
  hosts: PairingHostView[];
}

interface BluetoothOfferView {
  mac: string;
  channel: number;
  code: string;
  expiresAtMs: number;
}

interface BluetoothStatusView {
  active: boolean;
  mac: string | null;
  channel: number;
  expiryMs: number;
}

interface AutoPairStatusView {
  phoneDetected: boolean;
  state: "waiting" | "detected" | "pairing" | "paired" | "unavailable";
  message: string;
}

interface PairingStateView {
  paired: boolean;
  deviceName: string | null;
  brand: string | null;
  model: string | null;
  androidVersion: number | null;
  androidRelease: string | null;
  ip_address: string | null;
  pairedAt: number | null;
}

interface DeviceStatusView {
  battery_percent: number;
  storage_used_gb: number;
  storage_total_gb: number;
  wifi_connected: boolean;
  bluetooth_enabled: boolean;
}

interface DeviceStateView {
  connected: boolean;
  status: DeviceStatusView | null;
  updatedAt: number | null;
  latencyMs: number | null;
}

interface NotificationAppView {
  package: string;
  app: string;
  allowed: boolean;
}

interface PhoneNotificationView {
  package: string;
  app: string;
  title: string;
  body: string;
  timestamp_ms: number;
}

/** État de l’appel sur le téléphone (null = aucun appel). */
interface CallStateView {
  state: string;
  number?: string;
  name?: string;
  startedAt: number;
}

interface SmsView {
  id: number;
  thread_id: number;
  address: string;
  body: string;
  timestamp_ms: number;
  outgoing: boolean;
}

interface SmsResultView {
  id: number;
  ok: boolean;
  error?: string;
}

interface FileOfferView {
  id: number;
  name: string;
  size: number;
  mime: string;
  sha256: string;
}

interface FileProgressView {
  id: number;
  received: number;
  total: number;
  direction: "in" | "out";
}

interface FileHistoryView {
  id: number;
  name: string;
  size: number;
  direction: "in" | "out";
  path: string | null;
  timestamp_ms: number;
  error?: string;
}

interface FilesStateView {
  offers: FileOfferView[];
  history: FileHistoryView[];
  progress: FileProgressView[];
}

interface AdbDeviceView {
  serial: string;
  state: string;
  model?: string;
}

interface AdbStatusView {
  available: boolean;
  adbPath: string | null;
  devices: AdbDeviceView[];
  error?: string;
}

interface AdbResultView {
  ok: boolean;
  message: string;
}

interface ContactInfoView { id: string; name: string; phone: string; }
interface PhoneCommandResultView { command: string; ok: boolean; error?: string; }
interface LocationResultView {
  id: number;
  lat: number;
  lon: number;
  accuracy_m: number;
  provider: string;
  timestamp_ms: number;
}
interface LocationStateView {
  last: LocationResultView | null;
  locating: boolean;
  error: string | null;
  watch: { enabled: boolean; intervalSec: number };
}

declare module "*.png" {
  const value: string;
  export default value;
}
interface CalendarEventInfoView { id: string; title: string; start_ms: number; end_ms: number; }
interface PhotoInfoView { id: string; name: string; date_ms: number; size: number; thumb?: string; }
interface CaptureResultView { ok: boolean; error?: string; mime?: string; data?: string; }
interface PhotoDataView { id: string; mime: string; data: string; }
interface PhotoDeleteResultView { id: string; ok: boolean; error?: string; }
interface PhoneFileEntryView { path: string; name: string; size: number; is_dir: boolean; }

interface Window {
  kimobile?: {
    platform: string;
    pairing: {
      prepare: (host?: string) => Promise<PairingOfferView>;
      bluetoothPrepare: () => Promise<BluetoothOfferView>;
      bluetoothStop: () => Promise<boolean>;
      bluetoothStatus: () => Promise<BluetoothStatusView>;
      status: () => Promise<PairingStateView>;
      unpair: () => Promise<PairingStateView>;
      autoStatus: () => Promise<AutoPairStatusView>;
      autoCheck: () => Promise<AutoPairStatusView>;
      onAutoStatus: (callback: (status: AutoPairStatusView) => void) => () => void;
      onState: (callback: (state: PairingStateView) => void) => () => void;
    };
    notifications: {
      list: () => Promise<PhoneNotificationView[]>;
      apps: () => Promise<NotificationAppView[]>;
      setAllowed: (packages: string[]) => Promise<NotificationAppView[]>;
      all: () => Promise<boolean>;
      setAll: (enabled: boolean) => Promise<boolean>;
      clear: () => Promise<boolean>;
      onAll: (callback: (enabled: boolean) => void) => () => void;
      onNew: (callback: (notification: PhoneNotificationView) => void) => () => void;
      onCleared: (callback: () => void) => () => void;
      onApps: (callback: (apps: NotificationAppView[]) => void) => () => void;
    };
    device: {
      state: () => Promise<DeviceStateView>;
      onState: (callback: (state: DeviceStateView) => void) => () => void;
    };
    sms: {
      status: () => Promise<{ enabled: boolean; messages: SmsView[] }>;
      setEnabled: (enabled: boolean) => Promise<boolean>;
      send: (address: string, body: string) => Promise<number>;
      onUpdate: (callback: (messages: SmsView[]) => void) => () => void;
      onEnabled: (callback: (enabled: boolean) => void) => () => void;
      onResult: (callback: (result: SmsResultView) => void) => () => void;
    };
    files: {
      status: () => Promise<FilesStateView>;
      pick: () => Promise<string | null>;
      send: (filePath: string) => Promise<FileOfferView>;
      respond: (id: number, accepted: boolean) => Promise<boolean>;
      cancel: (id: number) => Promise<void>;
      openFolder: () => Promise<string>;
      onState: (callback: (state: FilesStateView) => void) => () => void;
    };
    adb: {
      status: () => Promise<AdbStatusView>;
      forward: (serial: string, localPort: number, remotePort: number) => Promise<AdbResultView>;
      reverse: (serial: string, remotePort: number, localPort: number) => Promise<AdbResultView>;
      screencap: (serial: string) => Promise<CaptureResultView>;
      connect: (address: string) => Promise<AdbResultView>;
      pair: (address: string, code: string) => Promise<AdbResultView>;
      openWirelessDebugging: (serial: string) => Promise<AdbResultView>;
      tap: (serial: string, x: number, y: number) => Promise<AdbResultView>;
      swipe: (serial: string, x1: number, y1: number, x2: number, y2: number, ms?: number) => Promise<AdbResultView>;
      key: (serial: string, key: string) => Promise<AdbResultView>;
      text: (serial: string, text: string) => Promise<AdbResultView>;
      startApp: (serial: string, pkg: string) => Promise<AdbResultView>;
      forceStop: (serial: string, pkg: string) => Promise<AdbResultView>;
      screenSize: (serial: string) => Promise<{ ok: boolean; width?: number; height?: number; error?: string }>;
      listApps: (serial: string) => Promise<{ ok: boolean; packages?: string[]; error?: string }>;
      shell: (serial: string, args: string[]) => Promise<AdbResultView>;
    };
    location: {
      state: () => Promise<LocationStateView>;
      request: () => Promise<{ ok: boolean; id?: number; error?: string }>;
      watch: (enabled: boolean, intervalSec: number) => Promise<{ ok: boolean; error?: string }>;
      clear: () => Promise<boolean>;
      onState: (cb: (state: LocationStateView) => void) => () => void;
    };
    control: {
      pc: (command: string) => Promise<{ ok: boolean; error?: string }>;
      phone: (command: string) => Promise<{ ok: boolean; error?: string }>;
      onPhoneResult: (cb: (result: PhoneCommandResultView) => void) => () => void;
    };
    call: {
      start: (number: string) => Promise<number>;
      control: (action: "accept" | "end") => Promise<boolean>;
      state: () => Promise<CallStateView | null>;
      onState: (cb: (state: CallStateView | null) => void) => () => void;
      onResult: (cb: (result: { id: number; ok: boolean; error?: string }) => void) => () => void;
    };
    data: {
      contacts: () => Promise<ContactInfoView[]>;
      calendar: () => Promise<CalendarEventInfoView[]>;
      photos: () => Promise<PhotoInfoView[]>;
      capture: () => Promise<CaptureResultView | null>;
      requestContacts: () => Promise<boolean>;
      addContact: (name: string, phone: string) => Promise<boolean>;
      requestCalendar: () => Promise<boolean>;
      requestPhotos: () => Promise<boolean>;
      requestFiles: () => Promise<boolean>;
      deleteFile: (path: string) => Promise<boolean>;
      requestCapture: () => Promise<boolean>;
      photo: (id: string) => Promise<PhotoDataView>;
      deletePhoto: (id: string) => Promise<boolean>;
      savePhoto: (id: string, name: string) => Promise<boolean>;
      onContacts: (cb: (items: ContactInfoView[]) => void) => () => void;
      onContactAddResult: (cb: (result: { ok: boolean; error?: string }) => void) => () => void;
      onCalendar: (cb: (items: CalendarEventInfoView[]) => void) => () => void;
      onPhotos: (cb: (items: PhotoInfoView[]) => void) => () => void;
      onPhotosDeleteResult: (cb: (result: PhotoDeleteResultView) => void) => () => void;
      onFilesList: (cb: (items: PhoneFileEntryView[]) => void) => () => void;
      onFilesDeleteResult: (cb: (result: { ok: boolean; error?: string }) => void) => () => void;
      onCapture: (cb: (result: CaptureResultView | null) => void) => () => void;
    };
    startup: {
      get: () => Promise<boolean>;
      set: (enabled: boolean) => Promise<boolean>;
    };
  };
}
