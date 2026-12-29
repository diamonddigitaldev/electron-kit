"use strict";

// The demo's electron-builder config, from the kit's config(): the kit's base
// config, the asking installer and its Linux .desktop file. The demo opens
// text files and has a right-click entry, so its installer asks about both,
// which CI installs and reads back out of the registry, and its .desktop file
// lists their MIME types, which CI reads back out of its .deb. Its uninstaller
// always removes a folder in its data, Downloaded Data, which CI checks too.

const { config } = require("@diamonddigitaldev/electron-kit/builder");

module.exports = config(require("./package.json"), {
    build: {
        appId: "com.diamonddigitaldev.electronkitdemo",
        productName: "electron-kit Demo",
        artifactName: "electron-kit-Demo-${version}.${ext}",
        files: ["src/**/*"],
        // Its packaged tests run this update server. The app-release workflow's
        // dry run builds it as an app is built, with its releases on GitHub.
        publish: process.env.KIT_DEMO_GITHUB_UPDATES
            ? { provider: "github", owner: "diamonddigitaldev", repo: "electron-kit" }
            : { provider: "generic", url: "http://127.0.0.1:47613/" },
        linux: { icon: "src/assets/icon.png", category: "Development" },
    },
    fileTypes: [
        { name: "Text File", ext: ["txt", "md"] },
        { name: "Data File", ext: ["json", "csv"] },
    ],
    contextMenu: { label: "Open with electron-kit Demo", folders: true },
    uninstall: { alwaysRemove: ["Downloaded Data"] },
});
