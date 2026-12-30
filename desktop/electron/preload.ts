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
    status: () => ipcRenderer.invoke("pairing:status"),
    unpair: () => ipcRenderer.invoke("pairing:unpair"),
    onState: (callback: (state: unknown) => void) => subscribe("pairing:state", callback),
  },
  notifications: {
    list: () => ipcRenderer.invoke("notifications:list"),
    apps: () => ipcRenderer.invoke("notifications:apps"),
    setAllowed: (packages: string[]) => ipcRenderer.invoke("notifications:setAllowed", packages),
    onNew: (callback: (notification: unknown) => void) => subscribe("notification:new", callback),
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
  },
  control: {
    pc: (command: string) => ipcRenderer.invoke("pc:command", command),
    phone: (command: string) => ipcRenderer.invoke("phone:command", command),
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
    requestCapture: () => ipcRenderer.invoke("data:requestCapture"),
    onContacts: (cb: (items: unknown) => void) => subscribe("data:contacts", cb),
    onContactAddResult: (cb: (result: unknown) => void) => subscribe("data:contactAddResult", cb),
    onCalendar: (cb: (items: unknown) => void) => subscribe("data:calendar", cb),
    onPhotos: (cb: (items: unknown) => void) => subscribe("data:photos", cb),
    onCapture: (cb: (result: unknown) => void) => subscribe("data:capture", cb),
  },
});
