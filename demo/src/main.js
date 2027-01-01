"use strict";

// electron-kit's demo: the smallest app on the kit, which the kit's
// real-Electron tests and packaging checks drive.
//
// kit.start() registers the kit's shared preload on the default session, so
// the main window gets window.kitAPI from the kit and window.electronAPI from
// the demo's own preload. The isolated window runs in a session of its own,
// from kit.sessions.isolated(), where the kit's preload is never registered:
// it gets electronAPI only, and its own channel is answered there only.
//
// The demo passes the kit its own settings (one only main changes, and a
// migration), its credits, its own menu item and a log in a file, so every
// piece of the kit is in use. It logs what it was opened with, which the log
// keeps without any folder. Its menu starts some sample work, which goes on in
// the system tray when the window is closed. It also shows a sample player in
// place of the demo's page (player.html): the dock, and full screen.

const path = require("path");
const { BrowserWindow } = require("electron");
const { IPC, ISOLATED_PARTITION, SETTINGS_DEFAULTS, MAIN_ONLY_SETTINGS } = require("./constants");

/** How long the menu's sample work goes on. */
const SAMPLE_WORK_MS = 30_000;

// Sample work for the tray: how many are going. The tray hears of each change.
let samples = 0;
const sampleWork = {
    start() {
        samples += 1;
        kit.tray.update();
    },
    finish() {
        samples = Math.max(0, samples - 1);
        kit.tray.update();
    },
};

const kit = require("@diamonddigitaldev/electron-kit/main").start({
    // package.json's build.appId: the Windows user model ID its shortcut carries.
    appId: "com.diamonddigitaldev.electronkitdemo",
    // The export folder is main's alone, and a whole path when it's set.
    // Version 1 of the demo's settings: a store from before it loses the
    // setting the demo dropped, and its old key.
    settings: {
        defaults: SETTINGS_DEFAULTS,
        mainOnly: MAIN_ONLY_SETTINGS,
        checks: { exportFolder: (folder) => folder === null || (typeof folder === "string" && path.isAbsolute(folder)) },
        version: 1,
        // Before the kit, the demo kept its accent switch beside the settings, as a key of its own.
        migrate: (settings, _from, old) => {
            delete settings.showGrid;
            if (typeof old.accentSample === "boolean") settings.showAccentSample = old.accentSample;
            return settings;
        },
        obsoleteKeys: ["recentFiles", "accentSample"],
    },
    // debug.log in userData, redacted; or, for the memory log's tests, in
    // memory, on disk only while keepLogOnDisk is on.
    log: process.env.KIT_DEMO_LOG === "memory" ? "memory" : "file",
    // The files it's opened with (argv, a second launch) reach the page as files:opened.
    // For their tests, the first at once, as a player would have it.
    files: process.env.KIT_DEMO_FILES === "first" ? { firstAtOnce: true } : true,
    credits: {
        lines: [
            ["Created and maintained by ", { text: "Diamond Digital Development", href: "https://diamonddigital.dev" }, "."],
            "This demo is licensed under the Apache 2.0 license.",
        ],
        donate: "https://buymeacoff.ee/willtda",
    },
    repository: "https://github.com/diamonddigitaldev/electron-kit",
    // For the allowlist's tests: the sites links may open on, beside the kit's own links above.
    ...(process.env.KIT_DEMO_ALLOW ? { openExternal: { allow: process.env.KIT_DEMO_ALLOW.split(" ") } } : {}),
    // Settings > Update. No check at launch, so a run of the tests never
    // checks unless a test asks; packaged, the demo updates from the server
    // its build names.
    updates: { checkOnLaunch: false },
    menu: {
        items: [
            { label: "Open Isolated Window", accelerator: "CmdOrCtrl+Shift+N", click: () => createIsolatedWindow() },
            { label: "Start Sample Work", click: () => {
                sampleWork.start();
                setTimeout(sampleWork.finish, SAMPLE_WORK_MS);
            } },
            // To see its drop zone, which fills the empty view.
            { label: "Empty Queue", click: () => kit.windows.main()?.webContents.send("demo:empty-queue") },
            // A form with a required field: its button is off until there's something in it.
            { label: "Add Server", click: () => kit.windows.main()?.webContents.send("demo:add-server") },
            { label: "Show Sample Player", click: () => kit.windows.main()?.loadFile(path.join(__dirname, "player.html")) },
            // Whoever asks for full screen, the kit's frame follows.
            { label: "Full Screen", accelerator: "F11", role: "togglefullscreen" },
        ],
    },
    // Closed with sample work going, the window hides and the demo goes on in
    // the tray, then quits as the work ends.
    tray: {
        icon: path.join(__dirname, "assets", "icon"),
        status: () => ({ count: samples, noun: "sample", line: `${samples} Running` }),
    },
});

/** Every window's webPreferences: the house's secure defaults, and the demo's own preload. */
const webPreferences = (extra = {}) => ({
    preload: path.join(__dirname, "preload.js"),
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    ...extra,
});

/** The main window: the kit's, its size and position kept between launches. */
function createMainWindow() {
    const win = kit.windows.createMain({
        page: path.join(__dirname, "index.html"),
        size: { width: 760, height: 600 },
        min: { width: 480, height: 400 },
        title: "electron-kit Demo",
        show: false,
        webPreferences: { preload: path.join(__dirname, "preload.js") },
        fullScreen: true,
    });
    win.once("ready-to-show", () => {
        win.show();
        // For the tests: on Windows a window is visible, and can be closed, while show() is still at work.
        globalThis.demoShown = true;
    });
}

function createIsolatedWindow() {
    const win = new BrowserWindow({
        width: 480,
        height: 320,
        title: "Isolated Window",
        show: false,
        webPreferences: webPreferences({ session: kit.sessions.isolated(ISOLATED_PARTITION) }),
    });
    // A secondary window has no menu of its own: the house menu belongs to the main window.
    win.removeMenu();
    win.once("ready-to-show", () => win.show());
    win.loadFile(path.join(__dirname, "isolated.html"));
}

// The demo's own channels go through kit.ipc.handle(), which answers the demo's
// own page only, as the kit's shared channels do: the main window's in the UI
// session, and the isolated window's in its own session, once the app is ready.
kit.ipc.handle(IPC.OPEN_ISOLATED_WINDOW, () => {
    createIsolatedWindow();
});
kit.ipc.handle(IPC.GET_ELECTRON_VERSION, () => process.versions.electron);

// For the update tests: every update request through the proxy KIT_DEMO_PROXY
// names (Electron's proxyRules). The demo's update server is on this machine,
// which Chromium never sends through a proxy unless told: <-loopback>.
if (process.env.KIT_DEMO_PROXY) kit.updater.setProxy({ proxyRules: process.env.KIT_DEMO_PROXY, proxyBypassRules: "<-loopback>" });
// For the tests, which change it from the main process (Playwright's app.evaluate()).
globalThis.demoKit = kit;
globalThis.demoWork = sampleWork;

kit.ready.then(() => {
    kit.ipc.handle(IPC.GET_ISOLATED_VERSION, () => process.versions.electron, { session: kit.sessions.isolated(ISOLATED_PARTITION) });
    kit.log.info("Opened with", JSON.stringify(process.argv));
    createMainWindow();
});
