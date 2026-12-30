import { useEffect, useState } from "react";
import { navItems } from "./data";
import { HomeView } from "./views/HomeView";
import { MirrorView } from "./views/MirrorView";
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

type Theme = "dark" | "light";

export function App() {
  const [active, setActive] = useState("Accueil");
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem("kimobile-theme") as Theme) || "dark");

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("kimobile-theme", theme);
  }, [theme]);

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
            key={item}
            className={`nav-item${item === active ? " active" : ""}`}
            aria-current={item === active ? "page" : undefined}
            onClick={() => setActive(item)}
          >
            {item}
          </button>
        ))}
        <div className="sidebar-footer">KI-MOBILE · v0.2.29</div>
      </nav>

      <main className="main">
        {active === "Accueil" && <HomeView onNavigate={setActive} />}
        {active === "Miroir écran" && <MirrorView />}
        {active === "Notifications" && <NotificationsView />}
        {active === "Messages" && <MessagesView />}
        {active === "WhatsApp/Telegram" && <AppMessagesView />}
        {active === "Fichiers" && <FilesView />}
        {active === "USB (ADB)" && <UsbView />}
        {active === "Contacts" && <ContactsView />}
        {active === "Agenda" && <AgendaView />}
        {active === "Photos" && <PhotosView />}
        {active === "Capture" && <CaptureView />}
        {!["Accueil", "Miroir écran", "Notifications", "Messages", "WhatsApp/Telegram", "Fichiers", "USB (ADB)", "Contacts", "Agenda", "Photos", "Capture"].includes(active) && <ComingSoonView title={active} />}
      </main>
    </div>
  );
}
