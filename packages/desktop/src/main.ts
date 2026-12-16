import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { BrowserWindow, Menu, Notification, app, dialog, safeStorage, session, shell } from 'electron';
import { needsQuitConfirmation, plainSecretBox, startCore, type CoreOptions, type RunningCore } from '@yes-chef/core';
import type { Language, Notification as Notice } from '@yes-chef/core/api';
import { APP_ID, PRODUCT_NAME } from './app-info.js';
import { buildConfig } from './build-config.generated.js';
import { closePrompt, settleWithin } from './closing.js';
import { menuTemplate } from './menu.js';
import { appFiles } from './paths.js';
import { navigationTo, notificationRoute, watchingChat, type WindowState } from './route.js';
import { createSafeSecretBox } from './secret-box.js';
import { isAllowedPermission, isExternalUrl, navigationAction } from './security.js';
import { loginShell, mergePath, readLoginShellPath } from './shell-path.js';
import { SMOKE_FLAG, cliRunner, runSmoke } from './smoke.js';
import { languageFromConfig, notificationText, textsFor } from './texts.js';

const DEV_SERVER_URL = `http://127.0.0.1:${buildConfig.devPort}`;
const CLOSE_TIMEOUT_MS = 10_000;

const bundleDir = import.meta.dirname;
const smoke = process.argv.includes(SMOKE_FLAG);
const dev = !smoke && process.env['YES_CHEF_DEV'] === '1';
const home = resolve(process.env['YES_CHEF_HOME'] || join(homedir(), '.yes-chef'));
// When launched as a file like `electron dist/main.js`, `app.getVersion()` reads the Electron version from the
// package.json file located alongside the main.js (the same package.json as installed in the app).
const { version } = JSON.parse(readFileSync(join(bundleDir, 'package.json'), 'utf8')) as { version: string };

let current: { win: BrowserWindow; url: string } | undefined;
/** Capture the notification that stays active to prevent its garbage collection. */
const liveNotifications = new Set<Notification>();

async function main(): Promise<void> {
  if (smoke) {
    // Always receive the user's data folder to ensure confirmation runs do not modify the user's data folder.
    if (!process.env['YES_CHEF_HOME']) {
      return finishSmoke(false, 'SMOKE FAIL YES_CHEF_HOME is not set');
    }
    app.dock?.hide();
    // Place the Chromium user data inside the confirmation data folder as well.
    app.setPath('userData', join(home, 'electron'));
  } else if (!app.requestSingleInstanceLock()) {
    return app.quit();
  }
  if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

  app.on('second-instance', showWindow);
  app.on('window-all-closed', () => app.quit());

  const [shellPath] = await Promise.all([
    process.platform === 'win32' ? null : readLoginShellPath(loginShell()),
    app.whenReady(),
  ]);
  if (shellPath) process.env['PATH'] = mergePath(shellPath, process.env['PATH']);

  const { cliEntry, viewDir, a2uiCatalog, builtinPluginsDir } = appFiles({
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    bundleDir,
  });
  const options: CoreOptions = {
    home,
    version,
    cliEntry,
    builtinPluginsDir,
    a2uiBasicCatalog: a2uiCatalog,
    nodePath: process.execPath,
    runAsNode: true,
    ...(dev ? { dev } : { viewDir }),
  };

  if (smoke) {
    const result = await runSmoke({
      version,
      // If the keychain authorization window appears, the headless check is halted.
      start: () => startCore({ ...options, port: 0, secretBox: plainSecretBox() }),
      fetch,
      runCli: cliRunner(home),
    });
    return finishSmoke(result.ok, result.line);
  }

  // safeStorage can only be used after the app is ready. Confirm its availability here.
  let core: RunningCore;
  let language = configLanguage();
  const secretBox = createSafeSecretBox(safeStorage, { fallback: plainSecretBox() });
  try {
    core = await startCore({ ...options, secretBox, osNotify: (notice) => osNotify(notice, language) });
  } catch (error) {
    dialog.showErrorBox(textsFor(configLanguage()).startFailed, error instanceof Error ? error.message : String(error));
    app.exit(1);
    return;
  }

  bindShutdown(core);
  const setMenu = (language: Language) => {
    const template = menuTemplate({
      platform: process.platform,
      dev,
      texts: textsFor(language).menu,
      appName: PRODUCT_NAME,
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  };
  language = core.engine.getConfig().language;
  setMenu(language);
  core.engine.subscribe((event) => {
    if (event.type === 'config' && event.config.language !== language) {
      language = event.config.language;
      setMenu(language);
    }
  });

  // Uses 127.0.0.1. Localhost may resolve to IPv6, but the workflow engine only accepts connections from 127.0.0.1
  const url = dev ? DEV_SERVER_URL : core.url;
  guardSession();
  const win = createWindow(url, core);
  current = { win, url };
  win.on('closed', () => {
    current = undefined;
  });
}

function createWindow(appUrl: string, running: RunningCore): BrowserWindow {
  const win = new BrowserWindow({
    title: PRODUCT_NAME,
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 600,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // Replaces the <title> on the screen with the product name
  win.on('page-title-updated', (event) => event.preventDefault());

  const appOrigin = new URL(appUrl).origin;
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Link with target="_blank": opens in the default browser instead of creating a new window
    if (isExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => {
    const action = navigationAction(event.url, appOrigin);
    if (action === 'allow') return;
    event.preventDefault();
    if (action === 'external') void shell.openExternal(event.url);
  });

  let state: 'open' | 'asking' | 'confirmed' = 'open';
  win.on('close', (event) => {
    if (state === 'confirmed') return;
    event.preventDefault();
    if (state === 'asking') return;
    state = 'asking';
    void confirmQuit(win, running).then((quit) => {
      state = quit ? 'confirmed' : 'open';
      if (quit) app.quit();
    });
  });

  win.loadURL(appUrl).catch((error: unknown) => {
    console.error(
      dev
        ? `Could not open the UI. Check that the Vite dev server is running with pnpm --filter @yes-chef/view dev.`
        : 'Could not open the UI',
      error,
    );
  });
  return win;
}

async function confirmQuit(win: BrowserWindow, running: RunningCore): Promise<boolean> {
  try {
    const texts = textsFor(running.engine.getConfig().language);
    const prompt = closePrompt(running.engine.listTasks().filter(needsQuitConfirmation).length, texts.close);
    return !prompt || (await dialog.showMessageBox(win, prompt)).response === 0;
  } catch (error) {
    console.error('Could not show the quit confirmation', error);
    return true;
  }
}

// Delay quitting once, up to a time limit, while the engine saves state and stops agents. Ignore further quit
// requests meanwhile.
function bindShutdown(core: RunningCore) {
  let stopping = false;
  function stop(event: Electron.Event) {
    event.preventDefault();
    if (stopping) return;
    stopping = true;
    void settleWithin(core.close(), CLOSE_TIMEOUT_MS).then((result) => {
      if (result !== 'done') console.error(`Could not shut down the workflow engine: ${result}`);
      app.off('will-quit', stop);
      app.quit();
    });
  }
  app.on('will-quit', stop);
}

function osNotify(event: Notice, language: Language) {
  if (!Notification.isSupported()) return;
  if (watchingChat(event.chatId, windowState())) return;
  const notice = new Notification(notificationText(language, event));
  const forget = () => liveNotifications.delete(notice);
  notice.on('click', () => {
    forget();
    openRoute(notificationRoute(event));
  });
  notice.on('close', forget);
  notice.on('failed', forget);
  liveNotifications.add(notice);
  notice.show();
}

function windowState(): WindowState | null {
  const win = current?.win;
  return win && !win.isDestroyed() ? { focused: win.isFocused(), url: win.webContents.getURL() } : null;
}

function openRoute(hash: string | null): void {
  const window = showWindow();
  if (!window || !hash) return;
  const { win, url } = window;
  const target = navigationTo(hash, win.webContents.getURL(), url);
  if (target.kind === 'hash') void win.webContents.executeJavaScript(target.script);
  else void win.loadURL(target.url);
}

function showWindow() {
  if (!current || current.win.isDestroyed()) return;
  const { win } = current;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return current;
}

function guardSession(): void {
  const { defaultSession } = session;
  defaultSession.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(isAllowedPermission(permission)),
  );
  defaultSession.setPermissionCheckHandler((_contents, permission) => isAllowedPermission(permission));
}

function configLanguage() {
  try {
    return languageFromConfig(readFileSync(join(home, 'config.json'), 'utf8'));
  } catch {
    return languageFromConfig(null);
  }
}

function finishSmoke(ok: boolean, line: string): void {
  process.stdout.write(`${line}\n`, () => app.exit(ok ? 0 : 1));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  if (smoke) return finishSmoke(false, `SMOKE FAIL main: ${message}`);
  console.error(error);
  app.exit(1);
});
