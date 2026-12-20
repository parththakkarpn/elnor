/// <reference types="vite/client" />

export interface DesktopDownloadInfo {
  filename: string;
  savePath: string;
  state: "completed" | "interrupted" | "cancelled" | string;
}

interface ElnorDesktopBridge {
  apiBase?: string;
  apiToken?: string;
  isMac?: boolean;
  platform?: string;
  onDownloadComplete?: (cb: (info: DesktopDownloadInfo) => void) => () => void;
  showItemInFolder?: (fullPath: string) => Promise<boolean>;
  openExternalFile?: (fullPath: string) => Promise<boolean>;
}

declare global {
  interface Window {
    elnorDesktop?: ElnorDesktopBridge;
  }
}

export {};
