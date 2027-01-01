"use strict";

// The demo's own preload: its own bridge, window.electronAPI, beside the kit's
// window.kitAPI, which the kit's session preload gives every window in the
// default session.
//
// IMPORTANT: it runs sandboxed, where require() allows only "electron" (and,
// before Electron 45, "events", "timers" and "url"), so the channel names are
// inlined rather than required from ./constants.

const { contextBridge, ipcRenderer } = require("electron");

const CH = {
    GET_ELECTRON_VERSION: "demo:get-electron-version",
    OPEN_ISOLATED_WINDOW: "demo:open-isolated-window",
    GET_ISOLATED_VERSION: "isolated:get-electron-version",
    EMPTY_QUEUE: "demo:empty-queue",
    ADD_SERVER: "demo:add-server",
};

contextBridge.exposeInMainWorld("electronAPI", {
    getElectronVersion: () => ipcRenderer.invoke(CH.GET_ELECTRON_VERSION),
    openIsolatedWindow: () => ipcRenderer.invoke(CH.OPEN_ISOLATED_WINDOW),
    // The isolated window's own channel: answered there only.
    getIsolatedElectronVersion: () => ipcRenderer.invoke(CH.GET_ISOLATED_VERSION),
    // The menu's Empty Queue.
    onEmptyQueue: (callback) => ipcRenderer.on(CH.EMPTY_QUEUE, () => callback()),
    // The menu's Add Server.
    onAddServer: (callback) => ipcRenderer.on(CH.ADD_SERVER, () => callback()),
    // Whether this window's renderer runs sandboxed: shown in the demo, and checked by its tests.
    sandboxed: process.sandboxed === true,
});
