const { app, BrowserWindow, Menu, dialog, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    title: 'NetSim Firewall Lab',
    backgroundColor: '#080d1a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (isDev) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  const template = [
    {
      label: 'Fichier',
      submenu: [
        {
          label: 'Recharger l’application',
          accelerator: 'CmdOrCtrl+R',
          click: () => win.reload(),
        },
        { type: 'separator' },
        {
          label: 'Quitter',
          accelerator: 'CmdOrCtrl+Q',
          role: 'quit',
        },
      ],
    },
    {
      label: 'Édition',
      submenu: [
        { label: 'Annuler', role: 'undo' },
        { label: 'Rétablir', role: 'redo' },
        { type: 'separator' },
        { label: 'Copier', role: 'copy' },
        { label: 'Coller', role: 'paste' },
        { label: 'Tout sélectionner', role: 'selectAll' },
      ],
    },
    {
      label: 'Affichage',
      submenu: [
        { label: 'Zoom +', role: 'zoomIn' },
        { label: 'Zoom -', role: 'zoomOut' },
        { label: 'Taille réelle', role: 'resetZoom' },
        { type: 'separator' },
        { label: 'Plein écran', role: 'togglefullscreen' },
        { label: 'Outils de développement', role: 'toggleDevTools' },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

ipcMain.handle('netsim:save-json', async (_event, jsonText) => {
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Exporter la topologie NetSim',
    defaultPath: `netsim-lab-${Date.now()}.json`,
    filters: [{ name: 'Fichier JSON', extensions: ['json'] }],
  });
  if (canceled || !filePath) return { saved: false };
  fs.writeFileSync(filePath, jsonText, 'utf-8');
  return { saved: true, filePath };
});

ipcMain.handle('netsim:open-json', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Importer une topologie NetSim',
    properties: ['openFile'],
    filters: [{ name: 'Fichier JSON', extensions: ['json'] }],
  });
  if (canceled || !filePaths.length) return { canceled: true };
  const content = fs.readFileSync(filePaths[0], 'utf-8');
  return { canceled: false, content };
});

ipcMain.handle('netsim:save-binary', async (_event, opts) => {
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Exporter le document NetSim',
    defaultPath: opts.defaultPath || `netsim-export-${Date.now()}`,
    filters: opts.filters || [],
  });
  if (canceled || !filePath) return { saved: false };
  fs.writeFileSync(filePath, Buffer.from(opts.base64, 'base64'));
  return { saved: true, filePath };
});

app.whenReady().then(() => {
  createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
