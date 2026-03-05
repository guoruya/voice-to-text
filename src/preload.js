import { contextBridge, ipcRenderer } from 'electron';
import { createElectronAPI } from './electron-api';

const electronAPI = createElectronAPI(ipcRenderer.invoke.bind(ipcRenderer));

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('electronAPI', electronAPI);
} else {
  window.electronAPI = electronAPI;
}
