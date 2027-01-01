// Navigation principale de l'application (libellé + icône SVG).
export type NavIcon =
  | "home" | "messages" | "chat" | "bell" | "files"
  | "mirror" | "location" | "capture" | "contacts" | "agenda" | "photos" | "usb" | "settings";

export const navItems: { name: string; icon: NavIcon }[] = [
  { name: "Accueil", icon: "home" },
  { name: "Messages", icon: "messages" },
  { name: "WhatsApp/Telegram", icon: "chat" },
  { name: "Notifications", icon: "bell" },
  { name: "Fichiers", icon: "files" },
  { name: "Miroir écran", icon: "mirror" },
  { name: "Localisation", icon: "location" },
  { name: "Capture", icon: "capture" },
  { name: "Contacts", icon: "contacts" },
  { name: "Agenda", icon: "agenda" },
  { name: "Photos", icon: "photos" },
  { name: "USB (ADB)", icon: "usb" },
  { name: "Paramètres", icon: "settings" },
];

