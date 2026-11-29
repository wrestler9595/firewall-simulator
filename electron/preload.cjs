const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  saveJson: (jsonText) => ipcRenderer.invoke('netsim:save-json', jsonText),
  openJson: () => ipcRenderer.invoke('netsim:open-json'),
  saveBinary: (opts) => ipcRenderer.invoke('netsim:save-binary', opts),
});
