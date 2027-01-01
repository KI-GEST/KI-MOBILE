import { contextBridge, ipcRenderer, IpcRendererEvent } from "electron";

/** Abonne le renderer à un canal du processus principal et renvoie la fonction de désabonnement. */
function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

// Seules les fonctions listées ici sont accessibles au renderer.
contextBridge.exposeInMainWorld("kimobile", {
  platform: process.platform,
  pairing: {
    prepare: (host?: string) => ipcRenderer.invoke("pairing:prepare", host),
    bluetoothPrepare: () => ipcRenderer.invoke("pairing:bluetoothPrepare"),
    bluetoothStop: () => ipcRenderer.invoke("pairing:bluetoothStop"),
    bluetoothStatus: () => ipcRenderer.invoke("pairing:bluetoothStatus"),
    status: () => ipcRenderer.invoke("pairing:status"),
    unpair: () => ipcRenderer.invoke("pairing:unpair"),
    autoStatus: () => ipcRenderer.invoke("pairing:autoStatus"),
    autoCheck: () => ipcRenderer.invoke("pairing:autoCheck"),
    onAutoStatus: (callback: (status: unknown) => void) => subscribe("pairing:autoStatus", callback),
    onState: (callback: (state: unknown) => void) => subscribe("pairing:state", callback),
  },
  notifications: {
    list: () => ipcRenderer.invoke("notifications:list"),
    apps: () => ipcRenderer.invoke("notifications:apps"),
    setAllowed: (packages: string[]) => ipcRenderer.invoke("notifications:setAllowed", packages),
    all: () => ipcRenderer.invoke("notifications:all"),
    setAll: (enabled: boolean) => ipcRenderer.invoke("notifications:setAll", enabled),
    clear: () => ipcRenderer.invoke("notifications:clear"),
    onNew: (callback: (notification: unknown) => void) => subscribe("notification:new", callback),
    onAll: (callback: (enabled: unknown) => void) => subscribe("notifications:all", callback),
    onCleared: (callback: () => void) => subscribe("notifications:cleared", callback),
    onApps: (callback: (apps: unknown) => void) => subscribe("notifications:apps", callback),
  },
  device: {
    state: () => ipcRenderer.invoke("device:state"),
    onState: (callback: (state: unknown) => void) => subscribe("device:state", callback),
  },
  sms: {
    status: () => ipcRenderer.invoke("sms:status"),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke("sms:setEnabled", enabled),
    send: (address: string, body: string) => ipcRenderer.invoke("sms:send", address, body),
    onUpdate: (callback: (messages: unknown) => void) => subscribe("sms:update", callback),
    onEnabled: (callback: (enabled: unknown) => void) => subscribe("sms:enabled", callback),
    onResult: (callback: (result: unknown) => void) => subscribe("sms:result", callback),
  },
  files: {
    status: () => ipcRenderer.invoke("files:status"),
    pick: () => ipcRenderer.invoke("files:pick"),
    send: (filePath: string) => ipcRenderer.invoke("files:send", filePath),
    respond: (id: number, accepted: boolean) => ipcRenderer.invoke("files:respond", id, accepted),
    cancel: (id: number) => ipcRenderer.invoke("files:cancel", id),
    openFolder: () => ipcRenderer.invoke("files:openFolder"),
    onState: (callback: (state: unknown) => void) => subscribe("file:state", callback),
  },
  adb: {
    status: () => ipcRenderer.invoke("adb:status"),
    forward: (serial: string, localPort: number, remotePort: number) => ipcRenderer.invoke("adb:forward", serial, localPort, remotePort),
    reverse: (serial: string, remotePort: number, localPort: number) => ipcRenderer.invoke("adb:reverse", serial, remotePort, localPort),
    screencap: (serial: string) => ipcRenderer.invoke("adb:screencap", serial),
    connect: (address: string) => ipcRenderer.invoke("adb:connect", address),
    pair: (address: string, code: string) => ipcRenderer.invoke("adb:pair", address, code),
    openWirelessDebugging: (serial: string) => ipcRenderer.invoke("adb:openWirelessDebugging", serial),
    tap: (serial: string, x: number, y: number) => ipcRenderer.invoke("adb:tap", serial, x, y),
    swipe: (serial: string, x1: number, y1: number, x2: number, y2: number, ms?: number) => ipcRenderer.invoke("adb:swipe", serial, x1, y1, x2, y2, ms),
    key: (serial: string, key: string) => ipcRenderer.invoke("adb:key", serial, key),
    text: (serial: string, text: string) => ipcRenderer.invoke("adb:text", serial, text),
    startApp: (serial: string, pkg: string) => ipcRenderer.invoke("adb:startApp", serial, pkg),
    forceStop: (serial: string, pkg: string) => ipcRenderer.invoke("adb:forceStop", serial, pkg),
    screenSize: (serial: string) => ipcRenderer.invoke("adb:screenSize", serial),
    listApps: (serial: string) => ipcRenderer.invoke("adb:listApps", serial),
    shell: (serial: string, args: string[]) => ipcRenderer.invoke("adb:shell", { serial, args }),
  },
  location: {
    state: () => ipcRenderer.invoke("location:state"),
    request: () => ipcRenderer.invoke("location:request"),
    watch: (enabled: boolean, intervalSec: number) => ipcRenderer.invoke("location:watch", enabled, intervalSec),
    clear: () => ipcRenderer.invoke("location:clear"),
    onState: (cb: (state: unknown) => void) => subscribe("location:state", cb),
  },
  control: {
    pc: (command: string) => ipcRenderer.invoke("pc:command", command),
    phone: (command: string) => ipcRenderer.invoke("phone:command", command),
    onPhoneResult: (cb: (result: { command: string; ok: boolean; error?: string }) => void) =>
      subscribe("phone:commandResult", cb),
  },
  call: {
    start: (number: string) => ipcRenderer.invoke("call:start", number),
    control: (action: string) => ipcRenderer.invoke("call:control", action),
    state: () => ipcRenderer.invoke("call:state"),
    onState: (cb: (state: unknown) => void) => subscribe("call:state", cb),
    onResult: (cb: (result: unknown) => void) => subscribe("call:result", cb),
  },
  data: {
    contacts: () => ipcRenderer.invoke("data:contacts"),
    calendar: () => ipcRenderer.invoke("data:calendar"),
    photos: () => ipcRenderer.invoke("data:photos"),
    capture: () => ipcRenderer.invoke("data:capture"),
    requestContacts: () => ipcRenderer.invoke("data:requestContacts"),
    addContact: (name: string, phone: string) => ipcRenderer.invoke("data:addContact", name, phone),
    requestCalendar: () => ipcRenderer.invoke("data:requestCalendar"),
    requestPhotos: () => ipcRenderer.invoke("data:requestPhotos"),
    requestFiles: () => ipcRenderer.invoke("data:requestFiles"),
    deleteFile: (path: string) => ipcRenderer.invoke("data:deleteFile", path),
    requestCapture: () => ipcRenderer.invoke("data:requestCapture"),
    photo: (id: string) => ipcRenderer.invoke("data:photo", id),
    deletePhoto: (id: string) => ipcRenderer.invoke("data:deletePhoto", id),
    savePhoto: (id: string, name: string) => ipcRenderer.invoke("data:savePhoto", id, name),
    onContacts: (cb: (items: unknown) => void) => subscribe("data:contacts", cb),
    onContactAddResult: (cb: (result: unknown) => void) => subscribe("data:contactAddResult", cb),
    onCalendar: (cb: (items: unknown) => void) => subscribe("data:calendar", cb),
    onPhotos: (cb: (items: unknown) => void) => subscribe("data:photos", cb),
    onPhotosDeleteResult: (cb: (result: unknown) => void) => subscribe("data:photosDeleteResult", cb),
    onFilesList: (cb: (items: unknown) => void) => subscribe("data:filesList", cb),
    onFilesDeleteResult: (cb: (result: unknown) => void) => subscribe("data:filesDeleteResult", cb),
    onCapture: (cb: (result: unknown) => void) => subscribe("data:capture", cb),
  },
  startup: {
    get: () => ipcRenderer.invoke("startup:get"),
    set: (enabled: boolean) => ipcRenderer.invoke("startup:set", enabled),
  },
});
