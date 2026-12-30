"use strict";

// The app's main window, as File Converter makes it (kit.windows.createMain()):
//
// - the house's secure web preferences, always: sandboxed, isolated, no Node
//   in the page. An app may add its own (its preload), but asking for
//   nodeIntegration, or turning contextIsolation or the sandbox off, throws.
//   Spell checking is off unless asked for (start() gives every session no
//   dictionaries anyway: D28). A packaged app's has no Developer Tools
//   (dev-tools.js);
// - its size and position kept: saved 500 ms after it's resized or moved, and
//   as it closes, under windowBounds beside the settings (File Converter's own
//   key, so its saved bounds carry over), and put back at the next launch. A
//   position no longer on any screen (a monitor unplugged) is dropped, and the
//   window is centred instead;
// - its icon picked for the platform from one name: name.ico on Windows,
//   name.icns on macOS, name.png on Linux;
// - one main window: asked again while it's open, it's shown and focused;
// - with fullScreen: true, full screen for its page: the page asks for it and
//   hears each change, whoever made it (the page, a menu item, the system),
//   and the menu bar is hidden meanwhile. The page's frame hides the rest
//   (kit.js). Without it, full screen is Electron's own, and the kit does
//   nothing about it.
//
// start() quits the app when its last window closes (bar macOS, where an app
// stays until it's quit), and on macOS makes the main window again when the
// app is activated with none.

const { BrowserWindow, screen } = require("electron");
const { PUSH } = require("./channels");

/** How long after the last resize or move the bounds are saved. */
const SAVE_BOUNDS_DELAY_MS = 500;

/** The web preferences every window of the house has, which an app can't turn off. */
const SECURE = Object.freeze({ sandbox: true, contextIsolation: true, nodeIntegration: false });

/**
 * A window's web preferences: the house's secure ones, spell checking off
 * unless asked for, and the app's own. Throws if the app's would weaken them.
 * @param {Electron.WebPreferences} [own]
 * @param {{ devTools?: boolean }} [options] - devTools: false in a packaged app, where Developer Tools never open.
 */
function secureWebPreferences(own = {}, { devTools = true } = {}) {
    if (own.nodeIntegration === true) throw new Error("kit.windows: a window can't have nodeIntegration: the page gets Node through a preload instead.");
    if (own.nodeIntegrationInSubFrames === true || own.nodeIntegrationInWorker === true) throw new Error("kit.windows: a window can't have Node in its frames or workers.");
    if (own.contextIsolation === false) throw new Error("kit.windows: a window can't turn contextIsolation off.");
    if (own.sandbox === false) throw new Error("kit.windows: a window can't turn the sandbox off.");
    if (own.webSecurity === false) throw new Error("kit.windows: a window can't turn webSecurity off.");
    return { spellcheck: false, ...own, ...SECURE, ...(devTools ? {} : { devTools: false }) };
}

/**
 * The icon for this platform, from its name without an extension.
 * @param {string} name - e.g. path.join(__dirname, "assets", "diamondfileconverter").
 * @param {NodeJS.Platform} [platform]
 */
function iconPath(name, platform = process.platform) {
    return `${name}${platform === "win32" ? ".ico" : platform === "darwin" ? ".icns" : ".png"}`;
}

/**
 * Whether a saved position is still on a screen: its title bar, at least,
 * overlaps one display's work area by a reasonable margin.
 * @param {{ x: number, y: number, width: number }} bounds
 * @param {{ workArea: Electron.Rectangle }[]} displays
 */
function onAScreen({ x, y, width }, displays) {
    const MARGIN = 48;
    return displays.some(({ workArea: a }) => x + width - MARGIN > a.x && x + MARGIN < a.x + a.width && y >= a.y - MARGIN / 2 && y + MARGIN < a.y + a.height);
}

/**
 * Check createMain()'s options.
 * @param {object} options
 */
function checkMain(options) {
    const fail = (message) => {
        throw new Error(`kit.windows.createMain(): ${message}`);
    };
    const { page, size, min, icon, title, fullScreen } = options ?? {};
    if (typeof page !== "string" || page === "") fail("page must be the path of the window's HTML file.");
    const isSize = (value) => value && Number.isInteger(value.width) && Number.isInteger(value.height) && value.width > 0 && value.height > 0;
    if (!isSize(size)) fail("size must be { width, height }, the window's size the first time.");
    if (min !== undefined && !isSize(min)) fail("min must be { width, height }, the smallest it can be made.");
    if (icon !== undefined && (typeof icon !== "string" || icon === "")) fail("icon must be the icon's path without its extension.");
    if (title !== undefined && (typeof title !== "string" || title === "")) fail("title must be the app's name.");
    if (fullScreen !== undefined && typeof fullScreen !== "boolean") fail("fullScreen must be true or false.");
}

/**
 * Tell a window's page each time it goes full screen or leaves it, and hide
 * its menu bar meanwhile (macOS hides its own). The change is followed, not
 * the request: a window manager can refuse one. Returns what to call before
 * asking for one.
 * @param {Electron.BrowserWindow} win
 */
function followFullScreen(win) {
    const hasMenuBar = process.platform !== "darwin";
    let full = false;
    // Asked for full screen, Electron hides the menu bar itself, and brings it back when it's asked to leave. Not
    // when the system does either on its own, so the kit puts right what's left, once Electron has had its turn.
    let menuBarShown = win.isMenuBarVisible();
    /** Remember whether the menu bar shows, so an app that hides its own keeps it hidden. */
    const noteMenuBar = () => {
        if (!full && !win.isDestroyed() && !win.isFullScreen()) menuBarShown = win.isMenuBarVisible();
    };
    const fitMenuBar = () => {
        if (win.isDestroyed()) return;
        const visible = !full && menuBarShown;
        if (win.isMenuBarVisible() !== visible) win.setMenuBarVisibility(visible);
    };
    const changed = (on) => {
        // Said twice (a page's own full screen inside the window's), it's one change.
        if (on === full || win.isDestroyed()) return;
        // Windows says so before Electron hides the menu bar. Linux can say so after, so hidden there may be Electron's.
        if (on && (process.platform === "win32" || win.isMenuBarVisible())) menuBarShown = win.isMenuBarVisible();
        full = on;
        if (hasMenuBar) setImmediate(fitMenuBar);
        win.webContents.send(PUSH.WINDOW_FULL_SCREEN, on);
    };
    win.on("focus", noteMenuBar);
    win.on("blur", noteMenuBar);
    win.on("enter-full-screen", () => changed(true));
    win.on("leave-full-screen", () => changed(false));
    return noteMenuBar;
}

/**
 * The windows module, which start() makes.
 * @param {{ bounds: { get(): object | null, set(bounds: object): void }, devTools?: boolean, onMainCreated?: (win: Electron.BrowserWindow) => void }} options
 *   bounds: where the main window's bounds are kept (store.js). devTools: false in a packaged app. onMainCreated:
 *   told about each main window made (instance.js sends it the files).
 */
function createWindows({ bounds, devTools = true, onMainCreated = () => {} }) {
    let main = null;
    let lastOptions = null;
    let noteMenuBar = null;

    /**
     * Make the app's main window and load its page, or show the one that's open.
     * @param {{
     *   page: string,
     *   size: { width: number, height: number },
     *   min?: { width: number, height: number },
     *   title?: string,
     *   icon?: string,
     *   webPreferences?: Electron.WebPreferences,
     *   show?: boolean,
     *   fullScreen?: boolean,
     * }} options
     *   page: the HTML file. size: its size the first time. min: the least it
     *   can be made. icon: the icon's path without its extension.
     *   webPreferences: the app's own (its preload), over the house's.
     *   fullScreen: its page can go full screen, and the frame follows.
     * @returns {Electron.BrowserWindow}
     */
    function createMain(options) {
        checkMain(options);
        const webPreferences = secureWebPreferences(options.webPreferences, { devTools });
        if (main && !main.isDestroyed()) {
            if (main.isMinimized()) main.restore();
            main.show();
            main.focus();
            return main;
        }
        lastOptions = options;

        const saved = bounds.get();
        const size = saved ?? options.size;
        const placed = saved && saved.x !== undefined && saved.y !== undefined && onAScreen(saved, screen.getAllDisplays());
        const win = new BrowserWindow({
            width: Math.max(size.width, options.min?.width ?? 0),
            height: Math.max(size.height, options.min?.height ?? 0),
            ...(placed ? { x: saved.x, y: saved.y } : {}),
            ...(options.min ? { minWidth: options.min.width, minHeight: options.min.height } : {}),
            ...(options.title ? { title: options.title } : {}),
            ...(options.icon ? { icon: iconPath(options.icon) } : {}),
            show: options.show ?? true,
            webPreferences,
        });
        main = win;
        noteMenuBar = options.fullScreen ? followFullScreen(win) : null;

        // A debounced save, so a drag doesn't write the file at every step.
        let timer = null;
        const save = () => {
            if (!win.isDestroyed() && !win.isMinimized() && !win.isMaximized() && !win.isFullScreen()) bounds.set(win.getBounds());
        };
        const saveSoon = () => {
            clearTimeout(timer);
            timer = setTimeout(save, SAVE_BOUNDS_DELAY_MS);
        };
        win.on("resize", saveSoon);
        win.on("move", saveSoon);
        win.on("close", () => {
            clearTimeout(timer);
            save();
        });
        win.on("closed", () => {
            if (main === win) main = null;
        });

        onMainCreated(win);
        win.loadFile(options.page);
        return win;
    }

    /** Whether a page is the main window's, and that window was made with fullScreen: true. */
    const canGoFullScreen = (contents) => Boolean(main && !main.isDestroyed() && main.webContents === contents && lastOptions.fullScreen);

    return {
        createMain,
        /** Whether the window of the page that asks is full screen, as the kit follows it. */
        isFullScreen: (contents) => canGoFullScreen(contents) && main.isFullScreen(),
        /** Ask for full screen, or to leave it, for the page that asks. */
        setFullScreen(contents, on) {
            if (!canGoFullScreen(contents)) throw new Error("This window can't go full screen: it wasn't made with kit.windows.createMain({ fullScreen: true }).");
            if (typeof on !== "boolean") throw new Error("Full screen is true or false.");
            noteMenuBar();
            main.setFullScreen(on);
        },
        /** The main window, or null when there's none. */
        main: () => (main && !main.isDestroyed() ? main : null),
        /** Make the main window again, as it was last made (macOS's activate). */
        reopen: () => (lastOptions ? createMain(lastOptions) : null),
    };
}

module.exports = { createWindows, secureWebPreferences, iconPath, onAScreen, SECURE, SAVE_BOUNDS_DELAY_MS };
