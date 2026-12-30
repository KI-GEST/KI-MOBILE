import { useEffect, useState } from "react";

const EMPTY: FilesStateView = { offers: [], history: [], progress: [] };

/** État des transferts de fichiers dans les deux sens. */
export function useFiles(): {
  state: FilesStateView;
  sendPicked: () => Promise<string | null>;
  sendPath: (filePath: string) => Promise<string | null>;
  respond: (id: number, accepted: boolean) => void;
  cancel: (id: number) => void;
  openFolder: () => void;
  error: string | null;
} {
  const [state, setState] = useState<FilesStateView>(EMPTY);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const api = window.kimobile?.files;
    if (!api) return;
    let active = true;
    api.status().then((s) => active && setState(s));
    const off = api.onState((s) => active && setState(s));
    return () => {
      active = false;
      off();
    };
  }, []);

  async function sendPath(filePath: string): Promise<string | null> {
    const api = window.kimobile?.files;
    if (!api) return null;
    setError(null);
    try {
      const offer = await api.send(filePath);
      return `Envoi proposé : ${offer.name}`;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      return null;
    }
  }

  async function sendPicked(): Promise<string | null> {
    const api = window.kimobile?.files;
    if (!api) return null;
    setError(null);
    try {
      const filePath = await api.pick();
      if (!filePath) return null;
      return await sendPath(filePath);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      return null;
    }
  }

  function respond(id: number, accepted: boolean): void {
    setError(null);
    void window.kimobile?.files.respond(id, accepted);
  }

  function cancel(id: number): void {
    void window.kimobile?.files.cancel(id);
  }

  function openFolder(): void {
    void window.kimobile?.files.openFolder();
  }

  return { state, sendPicked, sendPath, respond, cancel, openFolder, error };
}
