import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi } from '../src/desktop/desktopApi';

const api: DesktopApi = {
  isDesktop: true,
  getInfo: () => ipcRenderer.invoke('app:info'),
  db: {
    loadAll: () => ipcRenderer.invoke('db:loadAll'),
    get: (store, id) => ipcRenderer.invoke('db:get', store, id),
    batch: (ops) => ipcRenderer.invoke('db:batch', ops),
  },
  backup: {
    list: () => ipcRenderer.invoke('backup:list'),
    create: (kind) => ipcRenderer.invoke('backup:create', kind),
    restore: (name) => ipcRenderer.invoke('backup:restore', name),
    getSettings: () => ipcRenderer.invoke('backup:getSettings'),
    setSettings: (next) => ipcRenderer.invoke('backup:setSettings', next),
    chooseSecondaryDir: () => ipcRenderer.invoke('backup:chooseSecondaryDir'),
    status: () => ipcRenderer.invoke('backup:status'),
  },
  openFolder: (which) => ipcRenderer.invoke('app:openFolder', which),
  markLegacyImported: () => ipcRenderer.invoke('app:markLegacyImported'),
  onFlushRequest: (handler) => {
    ipcRenderer.removeAllListeners('app:flush-request');
    ipcRenderer.on('app:flush-request', (_event, token: string) => {
      void Promise.resolve()
        .then(handler)
        .catch(() => undefined)
        .finally(() => ipcRenderer.send('app:flush-done', token));
    });
  },
};

contextBridge.exposeInMainWorld('casenoteDesktop', api);
