"use strict";

// The system tray: the app keeps working while its window is closed
// (start({ tray })), as Dropgate does it.
//
// - Closing the main window with work going hides it instead, and the app's
//   icon shows in the tray: Windows' notification area, or a Linux desktop's
//   tray. Its menu opens the window, says how many are going, and quits. A
//   notification says so the first time in each run. With nothing going,
//   closing the window is as it is without a tray: the app quits with its
//   last window.
// - The app says what's going, in status(): how many, what they are, and the
//   line the icon shows. Counts only, never a name: a tray is in sight of
//   whoever is near the screen.
// - Once the work ends in the tray the app quits, as it would have when the
//   window closed, unless its stays() says there's still something to stay
//   for: a link it copied on Linux, where the clipboard loses it with the
//   app, or a notification still to be shown.
// - The app calls kit.tray.update() as its work changes. The end is judged
//   after the code that called it has returned, from what status() says then,
//   so an app may say its last upload is done before it has told anyone.
// - Quitting, by any way, never hides the window. An app may hold before-quit
//   back, to clean up or because it won't quit after all, and the window
//   hides again as before if so. If the quit closed the main window before
//   something else stopped it, the work goes on in the tray without one.
//
// Electron can't tell an app whether a Linux desktop shows its icon. Opening
// the app again always brings the window back (instance.js), or opens it if
// there's none, so that's what the notification says there.

const fs = require("fs");
const { app, BrowserWindow, Menu, Tray, nativeImage } = require("electron");
const format = require("../format");
const { createNotifier } = require("./notify");

/** What start()'s tray takes, and what each is. */
const OPTIONS = Object.freeze({ icon: "string", status: "function", stays: "function", closing: "function", open: "function", quit: "function" });

/** The tray's line with nothing going, while the app stays there. */
const NOTHING = "Nothing Running";

/** The icon's file for this platform: name.ico on Windows, which picks the size it needs from it, or name.png. */
const iconFile = (icon, platform = process.platform) => `${icon}${platform === "win32" ? ".ico" : ".png"}`;

/**
 * Check start()'s tray option. Returns it, or null for no tray.
 * @param {unknown} tray
 */
function checkTray(tray) {
    if (tray === undefined || tray === false) return null;
    const fail = (message) => {
        throw new Error(`kit.start(): ${message}`);
    };
    if (tray === null || typeof tray !== "object" || Array.isArray(tray)) fail("tray must be { icon, status }, with stays, closing, open and quit if the app needs them.");
    for (const [key, value] of Object.entries(tray)) {
        if (!Object.hasOwn(OPTIONS, key)) fail(`tray.${key} isn't an option. It takes ${Object.keys(OPTIONS).join(", ")}.`);
        if (value !== undefined && typeof value !== OPTIONS[key]) fail(`tray.${key} must be a ${OPTIONS[key]}.`);
    }
    if (!tray.icon) fail("tray.icon must be the icon's path without its extension.");
    if (!tray.status) fail("tray.status must be a function that says what's going.");
    // Electron shows an icon it can't read as an empty space, and says nothing.
    if (!fs.existsSync(iconFile(tray.icon))) fail(`tray.icon has no ${iconFile(tray.icon)}.`);
    return { ...tray };
}

/**
 * What the app says is going, checked.
 * @param {unknown} status - What its status() returned.
 * @returns {{ count: number, noun: string | [string, string], line: string }}
 */
function checkStatus(status) {
    const { count, noun, line } = status ?? {};
    if (!Number.isInteger(count) || count < 0) throw new Error("kit.tray: status() must give count, how many are going (0 for none).");
    if (count === 0) return { count, noun: "", line: NOTHING };
    const isWord = (word) => typeof word === "string" && word !== "";
    if (!isWord(noun) && !(Array.isArray(noun) && noun.length === 2 && noun.every(isWord))) throw new Error("kit.tray: status() must give noun, what's going (\"upload\"), or [one, many].");
    if (!isWord(line)) throw new Error("kit.tray: status() must give line, what the tray says is going.");
    return { count, noun, line };
}

/** The first-time notification's words. On Linux they're true whether or not the desktop has a tray. */
function trayNotice({ count, noun }, name, platform = process.platform) {
    const work = `${format.countOf(count, ...[noun].flat())} ${format.plural(count, "goes", "go")} on`;
    return platform === "linux"
        ? { title: "Still Running in the Background", body: `${work}. Open ${name} again to see ${format.plural(count, "it", "them")} or quit.` }
        : { title: "Still Running in the Tray", body: `${work} in the background. Open or quit ${name} from its tray icon.` };
}

/**
 * The tray, which start() makes.
 * @param {{
 *   options: ReturnType<typeof checkTray>,
 *   name: () => string,
 *   main: () => Electron.BrowserWindow | null,
 *   reopen: () => unknown,
 *   log?: { info(...args: unknown[]): void },
 * }} context
 *   options: the app's, or null for an app without a tray. name: the app's
 *   name. main: its main window, or null. reopen: makes that window again.
 */
function createTray({ options, name, main, reopen, log }) {
    /** @type {Electron.Tray | null} */
    let icon = null;
    let told = false;
    // The last before-quit: whether the app, or a window that wouldn't close, has held it back, asked each time.
    // The app's own listeners come after the kit's, so it isn't known as the event arrives, and a window can be
    // closed right after it.
    /** @type {{ event: Electron.Event, held: () => boolean }[] | null} */
    let heldBack = null;
    /** Whether the app is quitting, as far as anything but `event` says: what a window's own close asks. */
    const quitting = (event) => heldBack !== null && !heldBack.some((check) => check.event !== event && check.held());
    // The app was asked to quit since it went to the tray. One that held before-quit back to clean up isn't asked
    // again as its cancelled work ends.
    let asked = false;
    // Whether the main window closed because the app was quitting, and none has been made since.
    let closedByQuit = false;
    // Whether closing() has been asked about that one.
    let heard = false;

    const status = () => checkStatus(options.status());

    /** Bring the main window back, made again if it has gone. */
    function open() {
        if (options?.open) {
            options.open();
            return;
        }
        const win = main() ?? reopen();
        if (!win) return;
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
    }

    const notify = createNotifier({ open });

    const quit = () => (options.quit ? options.quit() : app.quit());

    function draw({ line }) {
        icon.setToolTip(`${name()}: ${line}`);
        icon.setContextMenu(Menu.buildFromTemplate([
            { label: `Open ${name()}`, click: open },
            { label: line, enabled: false },
            { type: "separator" },
            { label: "Quit", click: quit },
        ]));
    }

    function enter(now) {
        asked = false;
        if (!icon) {
            const image = nativeImage.createFromPath(iconFile(options.icon));
            const size = process.platform === "darwin" ? 18 : 32;
            icon = new Tray(process.platform === "win32" ? image : image.resize({ width: size, height: size }));
            // Windows opens the window on a click. Linux's trays open the menu.
            icon.on("click", open);
        }
        draw(now);
    }

    /**
     * Take the icon away. Destroyed once the event that asked has returned:
     * Open and Quit ask from the icon's own menu, and on Linux destroying a
     * tray inside its menu's click took the app down with it.
     */
    function leave() {
        const gone = icon;
        icon = null;
        if (gone) setImmediate(() => gone.destroy());
    }

    function tell(now) {
        if (told) return;
        told = true;
        notify(trayNotice(now, name()));
    }

    /** In the tray with nothing left going, and nothing to stay for: quit, as the app would have when its window closed. */
    function settle() {
        if (!icon || asked || status().count > 0 || options.stays?.()) return;
        // Asked once: a window that refuses isn't asked again at every update.
        asked = true;
        const win = main();
        // A minimised window isn't "visible" on Windows, but it's open.
        const others = BrowserWindow.getAllWindows().some((other) => other !== win && !other.isDestroyed() && (other.isVisible() || other.isMinimized()));
        if (others || process.platform === "darwin") {
            // Another window is open, or it's macOS: only the main one goes, and the app quits as it does without a tray.
            // The icon stays until it has gone: a window that refuses to close would be hidden with no way back.
            if (!win) leave();
            else {
                win.once("closed", leave);
                win.close();
            }
            return;
        }
        log?.info("Nothing is left going in the tray: Quitting.");
        app.quit();
    }

    /** A second launch found no main window: in the tray, or with work going on unseen, it opens one. */
    function launchedAgain() {
        if (options && !quitting() && (icon || status().count > 0)) open();
    }

    const settleSoon = () => setImmediate(settle);

    /**
     * The quit was held back after it had closed the main window: with work going, the app goes on in the tray, as
     * it would have if the window had closed with no quit. Only once that's known, so a quit that goes ahead never
     * shows the icon.
     */
    function keepWork() {
        if (!closedByQuit || icon || main()) return;
        if (!heard) {
            heard = true;
            // The quit didn't ask it as the window closed. There's no window left for its false to keep open.
            options.closing?.();
            // It may have quit again, which may go ahead, or made a window. Asked once, or the two could go round for ever.
            if (quitting() || icon || main()) return;
        }
        closedByQuit = false;
        const now = status();
        if (now.count === 0) return;
        enter(now);
        tell(now);
    }

    /** Any window, or its page, that stops itself closing has stopped the app quitting too. */
    function windowCreated(win) {
        const askAgain = (quit, stopped) => setImmediate(() => {
            if (quit !== heldBack || !stopped()) return;
            asked = false;
            keepWork();
        });
        win.on("close", (event) => {
            if (!quitting()) return;
            const held = () => event.defaultPrevented;
            heldBack.push({ event, held });
            askAgain(heldBack, held);
        });
        // For a page's beforeunload, preventDefault() lets the window close. So it isn't held until the app's own
        // listeners have run, and one may show a dialog and wait: a microtask comes after them all.
        win.webContents.on("will-prevent-unload", (event) => {
            if (!quitting()) return;
            const quit = heldBack;
            const held = () => !event.defaultPrevented;
            queueMicrotask(() => {
                quit.push({ event, held });
                askAgain(quit, held);
            });
        });
    }

    /** A main window was made: closing it with work going hides it, and the icon goes whenever it shows. */
    function mainCreated(win) {
        if (!options) return;
        closedByQuit = false;
        /** The close the quit asked for, until the window's own page refuses it. @type {Electron.Event | null} */
        let byQuit = null;
        win.webContents.on("will-prevent-unload", (event) => queueMicrotask(() => {
            if (!event.defaultPrevented) byQuit = null;
        }));
        win.on("closed", () => {
            closedByQuit = byQuit !== null && !byQuit.defaultPrevented;
            heard = false;
            // Its page may have taken a while to let it go, and something else stopped the quit meanwhile. At once: if
            // it was the last window, the app is about to quit unless its icon shows.
            if (!quitting()) keepWork();
        });
        win.on("close", (event) => {
            byQuit = quitting(event) ? event : null;
            if (byQuit) return;
            if (options.closing?.() === false) {
                event.preventDefault();
                return;
            }
            const now = status();
            if (now.count === 0) return;
            event.preventDefault();
            win.hide();
            enter(now);
            tell(now);
        });
        // On Windows show() handles other events before it says "show". A close among them has hidden the window
        // again by then, and without its icon there'd be no way back to it.
        win.on("show", () => {
            if (win.isVisible()) leave();
        });
        // One made already showing has had its show event.
        if (win.isVisible()) leave();
    }

    /** Wire the app's events. */
    function listen() {
        if (!options) return;
        app.on("before-quit", (event) => {
            heldBack = [{ event, held: () => event.defaultPrevented }];
            asked = true;
        });
        app.on("browser-window-created", (_event, win) => windowCreated(win));
        app.on("will-quit", (event) => {
            leave();
            // The app may hold this back too, usually to clean up, so no icon shows. Opening it again still opens a window.
            heldBack?.push({ event, held: () => event.defaultPrevented });
        });
    }

    const needsTray = (method) => {
        if (!options) throw new Error(`kit.tray.${method}(): start() wasn't given tray.`);
    };

    return {
        mainCreated,
        listen,
        open,
        launchedAgain,
        notify,
        settleSoon,
        /** The app's work changed: the icon says so, and the app quits if it's in the tray with nothing left. */
        update() {
            needsTray("update");
            if (!icon) return;
            draw(status());
            settleSoon();
        },
        /** Go to the tray with no window closed: an app launched only to do some work. Nothing while the main window shows. */
        show() {
            needsTray("show");
            if (main()?.isVisible()) return;
            enter(status());
            settleSoon();
        },
        /** Take the icon away: an app holding before-quit back to clean up. */
        hide() {
            needsTray("hide");
            leave();
        },
        get showing() {
            return icon !== null;
        },
    };
}

module.exports = { checkTray, checkStatus, trayNotice, createTray, iconFile, NOTHING };
