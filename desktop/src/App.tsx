import { useEffect, useState } from "react";
import { navItems, type NavIcon } from "./data";
import { HomeView } from "./views/HomeView";
import { MirrorView } from "./views/MirrorView";
import { LocationView } from "./views/LocationView";
import { ComingSoonView } from "./views/ComingSoonView";
import { NotificationsView } from "./views/NotificationsView";
import { MessagesView } from "./views/MessagesView";
import { AppMessagesView } from "./views/AppMessagesView";
import { FilesView } from "./views/FilesView";
import { UsbView } from "./views/UsbView";
import { ContactsView } from "./views/ContactsView";
import { AgendaView } from "./views/AgendaView";
import { PhotosView } from "./views/PhotosView";
import { CaptureView } from "./views/CaptureView";
import { SettingsView } from "./views/SettingsView";
import { ToastNotifications } from "./ToastNotifications";

type Theme = "dark" | "light";

function NavIconGlyph({ name }: { name: NavIcon }) {
  const common = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true as const };
  switch (name) {
    case "home":
      return <svg {...common}><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.8V21h14V9.8" /></svg>;
    case "messages":
      return <svg {...common}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>;
    case "chat":
      return <svg {...common}><path d="M21 11.5a7.5 7.5 0 0 1-10.9 6.7L6 19l.9-3.7A7.5 7.5 0 1 1 21 11.5z" /><path d="M9 10h.01M12 10h.01M15 10h.01" /></svg>;
    case "bell":
      return <svg {...common}><path d="M15 17H5.5a1 1 0 0 1-.8-1.6A7 7 0 0 0 6 11V9a6 6 0 1 1 12 0v2a7 7 0 0 0 1.3 4.4 1 1 0 0 1-.8 1.6H15z" /><path d="M9 17a3 3 0 0 0 6 0" /></svg>;
    case "files":
      return <svg {...common}><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v9A1.5 1.5 0 0 1 19.5 20h-15A1.5 1.5 0 0 1 3 18.5z" /></svg>;
    case "mirror":
      return <svg {...common}><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M10 17h4" /></svg>;
    case "location":
      return <svg {...common}><path d="M12 21s-7-6.2-7-11a7 7 0 1 1 14 0c0 4.8-7 11-7 11z" /><circle cx="12" cy="10" r="2.7" /></svg>;
    case "capture":
      return <svg {...common}><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" /></svg>;
    case "contacts":
      return <svg {...common}><path d="M17 21v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1" /><circle cx="10" cy="8" r="4" /><path d="M21 21v-1a4 4 0 0 0-3-3.9" /><path d="M16 4a4 4 0 0 1 0 7.8" /></svg>;
    case "agenda":
      return <svg {...common}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></svg>;
    case "photos":
      return <svg {...common}><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="8.5" cy="9.5" r="1.2" fill="currentColor" stroke="none" /><path d="m21 15-4.8-4.8a1 1 0 0 0-1.4 0L5 20" /></svg>;
    case "usb":
      return <svg {...common}><path d="M12 3v10" /><circle cx="12" cy="17" r="2" /><path d="m8 7 4-4 4 4" /><path d="M7 10h2v2H7zM15 10h2v2h-2z" /></svg>;
    case "settings":
      return <svg {...common}><circle cx="12" cy="12" r="3" /><path d="M19 12a7 7 0 0 0-.1-1l2.1-1.6-1.5-2.6-2.4 1a7 7 0 0 0-1.7-1l-.3-2.6h-3l-.3 2.6a7 7 0 0 0-1.7 1l-2.4-1-1.5 2.6L5.1 11a7 7 0 0 0 0 2l-2.1 1.6 1.5 2.6 2.4-1a7 7 0 0 0 1.7 1l.3 2.6h3l.3-2.6a7 7 0 0 0 1.7-1l2.4 1 1.5-2.6L18.9 13a7 7 0 0 0 .1-1z" /></svg>;
  }
}

export function App() {
  const [active, setActive] = useState("Accueil");
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem("kimobile-theme") as Theme) || "dark");
  const [navHidden, setNavHidden] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("kimobile-theme", theme);
  }, [theme]);

  function navigate(item: string) {
    if (item === active) return;
    setNavHidden(true);
    // Laisse l'animation de sortie jouer, puis change de vue.
    window.setTimeout(() => {
      setActive(item);
      setNavHidden(false);
    }, 140);
  }

  const known = new Set(navItems.map((n) => n.name));

  return (
    <div className="app">
      <header className="titlebar">
        <span className="logo" />
        <strong>KI-MOBILE</strong>
        <span className="muted">&nbsp;— Contrôle PC ↔ Android</span>
        <button className="btn theme-btn" onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))} aria-label="Changer le thème">
          {theme === "dark" ? "Mode clair" : "Mode sombre"}
        </button>
      </header>

      <nav className="sidebar" aria-label="Navigation principale">
        {navItems.map((item) => (
          <button
            key={item.name}
            className={`nav-item${item.name === active ? " active" : ""}`}
            aria-current={item.name === active ? "page" : undefined}
            onClick={() => navigate(item.name)}
            title={item.name}
          >
            <span className="nav-icon"><NavIconGlyph name={item.icon} /></span>
            <span className="nav-label">{item.name}</span>
          </button>
        ))}
        <div className="sidebar-footer">KI-MOBILE · v0.2.53</div>
      </nav>

      <main className="main">
        <div key={active} className={`view ${navHidden ? "view-leave" : "view-enter"}`}>
          {active === "Accueil" && <HomeView onNavigate={navigate} />}
          {active === "Miroir écran" && <MirrorView />}
          {active === "Localisation" && <LocationView />}
          {active === "Notifications" && <NotificationsView />}
          {active === "Messages" && <MessagesView />}
          {active === "WhatsApp/Telegram" && <AppMessagesView />}
          {active === "Fichiers" && <FilesView />}
          {active === "USB (ADB)" && <UsbView />}
          {active === "Contacts" && <ContactsView />}
          {active === "Agenda" && <AgendaView />}
          {active === "Photos" && <PhotosView />}
          {active === "Capture" && <CaptureView />}
          {active === "Paramètres" && <SettingsView />}
          {!known.has(active) && <ComingSoonView title={active} />}
        </div>
      </main>
      <ToastNotifications onOpen={navigate} />
    </div>
  );
}
