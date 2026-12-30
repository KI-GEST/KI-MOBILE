import { useEffect, useState } from "react";

/** État des SMS : activation explicite, messages reçus et résultat du dernier envoi. */
export function useSms(): {
  enabled: boolean;
  messages: SmsView[];
  setEnabled: (enabled: boolean) => void;
  send: (address: string, body: string) => Promise<number | null>;
  lastResult: SmsResultView | null;
} {
  const [enabled, setEnabledState] = useState(false);
  const [messages, setMessages] = useState<SmsView[]>([]);
  const [lastResult, setLastResult] = useState<SmsResultView | null>(null);

  useEffect(() => {
    const api = window.kimobile?.sms;
    if (!api) return;
    let active = true;
    api.status().then((s) => {
      if (!active) return;
      setEnabledState(s.enabled);
      setMessages(s.messages);
    });
    const offUpdate = api.onUpdate((list) => active && setMessages(list));
    const offEnabled = api.onEnabled((value) => {
      if (!active) return;
      setEnabledState(value);
      if (!value) setMessages([]);
    });
    const offResult = api.onResult((result) => active && setLastResult(result));
    return () => {
      active = false;
      offUpdate();
      offEnabled();
      offResult();
    };
  }, []);

  function setEnabled(value: boolean): void {
    void window.kimobile?.sms.setEnabled(value).then((next) => setEnabledState(next));
  }

  async function send(address: string, body: string): Promise<number | null> {
    const api = window.kimobile?.sms;
    if (!api) return null;
    setLastResult(null);
    try {
      return await api.send(address, body);
    } catch (e) {
      setLastResult({ id: 0, ok: false, error: e instanceof Error ? e.message : String(e) });
      return null;
    }
  }

  return { enabled, messages, setEnabled, send, lastResult };
}
