"use strict";

// Developer Tools: in development only, never in a shipped app.
//
// Run from its source (app.isPackaged is false), an app has Toggle Developer
// Tools on F12 in the house menu, whatever its version. In a packaged app,
// pre-releases included, nothing opens them:
//
// - the house menu has no item for them, and so no F12 (menu.js);
// - the main window is made with devTools: false, so Electron refuses to open
//   them there (windows.js);
// - in any other window, such as one the app makes itself, they're closed as
//   soon as they open (keepDevToolsClosed()).
//
// An app's own menu item can't bring them back: start() throws on one with a
// role that opens them, packaged or not, so it's found in development.

/** The menu roles that open Developer Tools, in lower case as Electron compares them. viewMenu's submenu has the item in it. */
const DEV_TOOLS_ROLES = Object.freeze(["toggledevtools", "viewmenu"]);

/**
 * The items, at any depth, whose role opens Developer Tools.
 * @param {Electron.MenuItemConstructorOptions[]} items
 * @returns {Electron.MenuItemConstructorOptions[]}
 */
function devToolsItems(items) {
    return items.flatMap((item) => [
        ...(DEV_TOOLS_ROLES.includes(String(item?.role).toLowerCase()) ? [item] : []),
        ...(Array.isArray(item?.submenu) ? devToolsItems(item.submenu) : []),
    ]);
}

/**
 * In a packaged app, close Developer Tools in any window as soon as they open.
 * Call it before the app makes a window.
 * @param {Electron.App} app
 */
function keepDevToolsClosed(app) {
    if (!app.isPackaged) return;
    app.on("web-contents-created", (_event, contents) => {
        contents.on("devtools-opened", () => contents.closeDevTools());
    });
}

module.exports = { devToolsItems, keepDevToolsClosed };
