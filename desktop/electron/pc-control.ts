import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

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

export function isAllowedPcCommand(command: string): command is PcCommandName {
  return (ALLOWED_PC_COMMANDS as readonly string[]).includes(command);
}

// Codes touches média/volume Windows (VK).
const MEDIA_KEYS: Record<Exclude<PcCommandName, "lock">, number> = {
  volume_up: 0xaf,
  volume_down: 0xae,
  mute: 0xad,
  media_play_pause: 0xb3,
  media_next: 0xb0,
  media_prev: 0xb1,
};

function mediaKeyScript(vk: number): string {
  // Script fixe (aucune donnée utilisateur interpolée hors du code VK numérique).
  return `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class K {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, int dwFlags, int dwExtraInfo);
}
"@;
[K]::keybd_event(${vk}, 0, 0, 0);
Start-Sleep -Milliseconds 30;
[K]::keybd_event(${vk}, 0, 2, 0);
`;
}

export async function executePcCommand(command: string): Promise<{ ok: boolean; error?: string }> {
  if (!isAllowedPcCommand(command)) {
    return { ok: false, error: "Commande non autorisée" };
  }
  try {
    if (command === "lock") {
      await execFileAsync("rundll32.exe", ["user32.dll,LockWorkStation"], { timeout: 5000, windowsHide: true });
      return { ok: true };
    }
    const vk = MEDIA_KEYS[command];
    await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", mediaKeyScript(vk)],
      { timeout: 8000, windowsHide: true },
    );
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Échec de la commande" };
  }
}
