const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');

// a controller button is not a "user gesture" to the browser: let sound start without a click or key press
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// on a machine with two graphics chips, use the fast one
app.commandLine.appendSwitch('force_high_performance_gpu');

const HIDDEN = !!process.env.SQUASH_HIDDEN;
if (HIDDEN) {
  // keep drawing even though nothing of the window can be seen
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 960,
    minHeight: 540,
    backgroundColor: '#0b0d12',
    title: 'Bageled',
    autoHideMenuBar: true,
    // automated runs can keep the window off the visible screen (it still renders at full speed)
    show: !HIDDEN,
    ...(HIDDEN ? { x: -4000, y: -4000, skipTaskbar: true, focusable: true } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.removeMenu();
  if (HIDDEN) win.showInactive();
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

ipcMain.on('quit', () => app.quit());
ipcMain.on('set-fullscreen', (e, on) => {
  // automated tests run windowed
  if (process.env.SQUASH_WINDOWED) return;
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w && w.isFullScreen() !== !!on) w.setFullScreen(!!on);
});
ipcMain.on('fullscreen', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w) w.setFullScreen(!w.isFullScreen());
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
