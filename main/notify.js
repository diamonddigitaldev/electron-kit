"use strict";

// The app's notifications (kit.notify({ title, body })). A click brings the
// main window back, from the tray or minimised, or made again if it has gone.
// Where the system shows no notifications, nothing happens.

const { Notification } = require("electron");

/**
 * @param {{ open: () => void }} options - open: brings the main window back (tray.js).
 */
function createNotifier({ open }) {
    // Held until it's clicked or closed, or its click could be lost with it.
    const shown = new Set();

    /**
     * Show a notification.
     * @param {{ title: string, body: string }} what
     */
    return function notify({ title, body } = {}) {
        for (const [key, value] of Object.entries({ title, body })) {
            if (typeof value !== "string" || value === "") throw new Error(`kit.notify(): ${key} must be the notification's ${key}.`);
        }
        if (!Notification.isSupported()) return;
        const notification = new Notification({ title, body });
        shown.add(notification);
        notification.on("click", () => {
            shown.delete(notification);
            open();
        });
        notification.on("close", () => shown.delete(notification));
        notification.show();
    };
}

module.exports = { createNotifier };
