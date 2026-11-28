"use strict";

// builder/base.json, the electron-builder config every app extends; config(),
// which builds an app's whole config on it; and assertBuildExtendsKit(), which
// an app's tests use to check it does.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");
const { assertBuildExtendsKit, KIT_BASE } = require("../testing");
const { config, outputDir, LINUX_CATEGORIES, MIME_TYPES, ALL_FILES, INSTALLER_DIR } = require("../builder");
const { installerScript, nsisString, sectionCount } = require("../builder/installer");
const { readPng, WIDTH, HEIGHT } = require("../builder/sidebar");
const { encodePng } = require("./helpers/png");
const kitPackage = require("../package.json");
const demoPackage = require("../demo/package.json");

const BASE = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "builder", "base.json"), "utf8"));

/**
 * The demo's electron-builder.cjs, with the kit it requires being this checkout (the demo's own copy may not
 * be installed). It's required from another folder, as the kit's Playwright tests do: config() finds the
 * demo's icon and accent from where its package.json is.
 */
function loadDemoBuild() {
    const resolve = Module._resolveFilename;
    Module._resolveFilename = function (request, ...rest) {
        if (request === "@diamonddigitaldev/electron-kit/builder") return require.resolve("../builder");
        return resolve.call(this, request, ...rest);
    };
    try {
        return require("../demo/electron-builder.cjs");
    } finally {
        Module._resolveFilename = resolve;
    }
}

/** A size × size icon: a disc of the colour on nothing, as RGBA. */
function discIcon(size, [r, g, b]) {
    const data = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            if ((x + 0.5 - size / 2) ** 2 + (y + 0.5 - size / 2) ** 2 > (size / 2.5) ** 2) continue;
            data.set([r, g, b, 255], (y * size + x) * 4);
        }
    }
    return { width: size, height: size, data };
}

/**
 * An app's folder, which config() reads from as electron-builder runs it: its
 * icon (src/app.png, a green disc) and its accent (the demo's, blue).
 */
const APP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "kit-builder-"));
fs.mkdirSync(path.join(APP_DIR, "src", "styles"), { recursive: true });
fs.writeFileSync(path.join(APP_DIR, "src", "app.png"), encodePng(discIcon(64, [32, 134, 55])));
fs.copyFileSync(path.join(__dirname, "..", "demo", "src", "styles", "accent.css"), path.join(APP_DIR, "src", "styles", "accent.css"));
process.chdir(APP_DIR);
test.after(() => {
    process.chdir(__dirname);
    fs.rmSync(APP_DIR, { recursive: true, force: true });
});

/** A BMP's pixel at x, y (from the top), as [r, g, b]. */
function bmpPixel(bmp, x, y) {
    const rowSize = Math.ceil((bmp.readInt32LE(18) * 3) / 4) * 4;
    const at = bmp.readUInt32LE(10) + (bmp.readInt32LE(22) - 1 - y) * rowSize + x * 3;
    return [bmp[at + 2], bmp[at + 1], bmp[at]];
}

const PKG = Object.freeze({ name: "app", version: "1.0.0" });
const BUILD = Object.freeze({
    appId: "com.diamonddigitaldev.app",
    productName: "App",
    publish: { provider: "github", owner: "diamonddigitaldev", repo: "App" },
    linux: { icon: "src/app.png", category: "AudioVideo" },
});

test("the base config: every channel's update file, NSIS on Windows under the house's menu folder, and AppImage, .deb and .rpm on Linux, with a maintainer", () => {
    assert.deepEqual(BASE, {
        generateUpdatesFilesForAllChannels: true,
        win: { target: ["nsis"] },
        nsis: { menuCategory: "Diamond Digital Development" },
        linux: {
            target: ["AppImage", "deb", "rpm"],
            // Every app's package.json author is "Name <https://…>", which npm reads as an email.
            maintainer: "Diamond Digital Development <will.knowles@diamonddigital.dev>",
        },
    });
});

test("the base config holds nothing an app must set itself, since an app can add to its lists but never take from them", () => {
    // electron-builder merges extends deeply: objects key by key, the app's winning, and lists joined.
    for (const key of ["appId", "productName", "artifactName", "publish", "files", "extraResources", "fileAssociations", "directories"]) {
        assert.ok(!Object.hasOwn(BASE, key), key);
    }
});

test("the package ships the base config and config(), and exports them by name", () => {
    assert.ok(kitPackage.files.includes("builder/"));
    assert.equal(kitPackage.exports["./builder/*"], "./builder/*");
    assert.equal(kitPackage.exports["./builder"], "./builder/index.js");
    assert.equal(KIT_BASE, "@diamonddigitaldev/electron-kit/builder/base.json");
    assert.equal(require.resolve(KIT_BASE), path.join(__dirname, "..", "builder", "base.json"));
});

test("the demo builds with config(), and publishes to the local update server its packaged tests run", () => {
    assert.equal(demoPackage.build, undefined, "package.json's build would win over electron-builder.cjs");
    const demo = loadDemoBuild();
    assert.doesNotThrow(() => assertBuildExtendsKit(demo));
    assert.deepEqual(demo.publish, { provider: "generic", url: "http://127.0.0.1:47613/" });
    assert.equal(demo.extraMetadata.desktopName, "com.diamonddigitaldev.electronkitdemo.desktop");
    assert.deepEqual(demo.linux.mimeTypes, ["text/plain", "text/markdown", "application/json", "text/csv"]);
    // scripts/check-installer.ps1 checks its uninstaller removes this folder.
    assert.ok(fs.readFileSync(demo.nsis.include, "utf8").includes('!insertmacro KitRemoveFolder "$APPDATA\\${APP_FILENAME}\\Downloaded Data"'));
    // Made from the demo's own icon, though this test runs in another folder.
    assert.notEqual(process.cwd(), path.join(__dirname, "..", "demo"));
    assert.ok(fs.statSync(demo.nsis.installerSidebar).size > 0);
});

test("config(): the app's build on the kit's base, with the asking installer, and the .desktop file named for its appId", () => {
    const built = config(PKG, { build: { ...BUILD, nsis: { artifactName: "App-Setup-${version}.${ext}" } } });
    assert.deepEqual(built, {
        ...BUILD,
        extends: KIT_BASE,
        nsis: {
            artifactName: "App-Setup-${version}.${ext}",
            oneClick: false,
            perMachine: false,
            allowElevation: true,
            createDesktopShortcut: true,
            createStartMenuShortcut: true,
            include: built.nsis.include,
            installerSidebar: built.nsis.installerSidebar,
            uninstallerSidebar: built.nsis.installerSidebar,
        },
        extraMetadata: { desktopName: "com.diamonddigitaldev.app.desktop" },
        linux: { icon: "src/app.png", category: "AudioVideo", syncDesktopName: true },
    });
    // Written outside the app, so it's never packed or committed, and named for what's in it.
    assert.equal(path.dirname(built.nsis.include), INSTALLER_DIR);
    assert.match(path.basename(built.nsis.include), /^installer-[0-9a-f]{16}\.nsh$/);
    assert.equal(config(PKG, { build: BUILD }).nsis.include, built.nsis.include);
    assert.equal(path.dirname(built.nsis.installerSidebar), INSTALLER_DIR);
    assert.match(path.basename(built.nsis.installerSidebar), /^sidebar-[0-9a-f]{16}\.bmp$/);
    assert.ok(path.isAbsolute(built.nsis.installerSidebar));
    assert.ok(fs.readFileSync(built.nsis.include, "utf8").startsWith("﻿; Made by @diamonddigitaldev/electron-kit's config()"));
    assert.doesNotThrow(() => assertBuildExtendsKit(built));
    // The app's own options are left as they were.
    assert.deepEqual(BUILD.linux, { icon: "src/app.png", category: "AudioVideo" });
    // Its own extraMetadata is kept.
    assert.deepEqual(config(PKG, { build: { ...BUILD, extraMetadata: { main: "src/main.js" } } }).extraMetadata, {
        main: "src/main.js",
        desktopName: "com.diamonddigitaldev.app.desktop",
    });
    // package.json may say the same desktopName.
    assert.doesNotThrow(() => config({ ...PKG, desktopName: "com.diamonddigitaldev.app.desktop" }, { build: BUILD }));
});

test("config(): file types become the .desktop file's MIME types, every name each is known by, with %F", () => {
    const built = config(PKG, {
        build: BUILD,
        fileTypes: [
            { name: "Audio File", ext: ["mp3", "ogg"] },
            { name: "Video File", ext: ["mp4", "m4v"] },
            { name: "Project", ext: ["dgp"], mimeTypes: { dgp: "application/x-dgp-project" } },
        ],
    });
    assert.deepEqual(built.linux.mimeTypes, [
        "audio/mpeg", "audio/mp3",
        "audio/ogg", "audio/x-vorbis+ogg", "audio/x-flac+ogg", "audio/x-opus+ogg",
        "video/mp4", "video/x-m4v",
        "application/x-dgp-project",
    ]);
    assert.deepEqual(built.linux.executableArgs, ["%F"]);
    assert.equal(built.fileAssociations, undefined, "electron-builder's own associations claim every type on Windows without asking");
    assert.equal(built.win, undefined);
});

test("config(): allFiles puts the app in Open With for any file", () => {
    const built = config(PKG, { build: BUILD, allFiles: true });
    assert.equal(ALL_FILES, "application/octet-stream");
    assert.deepEqual(built.linux.mimeTypes, [ALL_FILES]);
    assert.deepEqual(built.linux.executableArgs, ["%F"]);
});

test("config(): every extension the house's apps open has its MIME types in the kit's table", () => {
    // File Converter's 22; Media Player's are among them.
    for (const ext of ["mp3", "wav", "flac", "ogg", "aac", "m4a", "opus", "wma", "mp4", "mkv", "webm", "avi", "mov", "wmv", "flv", "jpg", "jpeg", "png", "webp", "gif", "bmp", "tiff"]) {
        assert.ok(MIME_TYPES[ext]?.length > 0, ext);
    }
    for (const [ext, types] of Object.entries(MIME_TYPES)) {
        assert.match(ext, /^[a-z0-9]+$/);
        for (const type of types) assert.match(type, /^(audio|video|image|text|application)\/[a-z0-9.+-]+$/, `${ext}: ${type}`);
    }
});

test("config() refuses what would claim types without asking, or leave the .desktop file wrong", () => {
    const cases = [
        [[null, { build: BUILD }], /first argument is the app's package\.json/],
        [[{ ...PKG, build: {} }, { build: BUILD }], /package\.json still has build/],
        [[PKG, { build: BUILD, contextMenus: {} }], /"contextMenus" isn't an option/],
        [[PKG, {}], /build must be the app's electron-builder options/],
        [[PKG, { build: { ...BUILD, extends: KIT_BASE } }], /build\.extends is the kit's to set/],
        [[PKG, { build: { ...BUILD, fileAssociations: [{ ext: "mp3" }] } }], /build\.fileAssociations is the kit's to set/],
        [[PKG, { build: { ...BUILD, win: { fileAssociations: [{ ext: "*" }] } } }], /build\.win\.fileAssociations is the kit's/],
        [[PKG, { build: { ...BUILD, linux: { ...BUILD.linux, mimeTypes: ["text/plain"] } } }], /build\.linux\.mimeTypes is the kit's/],
        [[PKG, { build: { ...BUILD, linux: { ...BUILD.linux, executableArgs: ["%U"] } } }], /build\.linux\.executableArgs is the kit's/],
        [[PKG, { build: { ...BUILD, extraMetadata: { desktopName: "app.desktop" } } }], /desktopName is the kit's/],
        [[PKG, { build: { ...BUILD, appId: "App" } }], /build\.appId must be/],
        [[PKG, { build: { ...BUILD, linux: { icon: "x.png" } } }], /build\.linux\.category must be one of/],
        [[PKG, { build: { ...BUILD, linux: { category: "Multimedia" } } }], /build\.linux\.category must be one of/],
        [[{ ...PKG, desktopName: "app.desktop" }, { build: BUILD }], /desktopName must be "com\.diamonddigitaldev\.app\.desktop"/],
        [[PKG, { build: BUILD, allFiles: true, fileTypes: [{ name: "A", ext: ["mp3"] }] }], /fileTypes or allFiles, not both/],
        [[PKG, { build: BUILD, allFiles: "yes" }], /allFiles must be true or false/],
        [[PKG, { build: BUILD, fileTypes: [] }], /fileTypes must be a list of groups/],
        [[PKG, { build: BUILD, fileTypes: [{ ext: ["mp3"] }] }], /needs a name/],
        [[PKG, { build: BUILD, fileTypes: [{ name: "Audio File", ext: [] }] }], /needs ext/],
        [[PKG, { build: BUILD, fileTypes: [{ name: "All Files", ext: ["*"] }] }], /sets allFiles: true/],
        [[PKG, { build: BUILD, fileTypes: [{ name: "Audio File", ext: [".mp3"] }] }], /"\.mp3" isn't an extension/],
        [[PKG, { build: BUILD, fileTypes: [{ name: "Audio File", ext: ["MP3"] }] }], /"MP3" isn't an extension/],
        [[PKG, { build: BUILD, fileTypes: [{ name: "A", ext: ["mp3"] }, { name: "B", ext: ["mp3"] }] }], /"mp3" is listed twice/],
        [[PKG, { build: BUILD, fileTypes: [{ name: "Project", ext: ["dgp"] }] }], /doesn't know the MIME type of "dgp"/],
        [[PKG, { build: BUILD, fileTypes: [{ name: "Project", ext: ["dgp"], mimeTypes: { dgp: "dgp" } }] }], /doesn't know the MIME type of "dgp"/],
        // The installer's.
        [[PKG, { build: { ...BUILD, nsis: { include: "installer.nsh" } } }], /build\.nsis\.include is the kit's to set\. The kit's installer asks/],
        [[PKG, { build: { ...BUILD, nsis: { perMachine: true } } }], /build\.nsis\.perMachine is the kit's/],
        [[PKG, { build: { ...BUILD, nsis: { oneClick: true } } }], /build\.nsis\.oneClick is the kit's/],
        [[PKG, { build: { ...BUILD, nsis: { createDesktopShortcut: false } } }], /build\.nsis\.createDesktopShortcut is the kit's/],
        [[PKG, { build: { ...BUILD, nsis: { script: "x.nsi" } } }], /build\.nsis\.script is the kit's/],
        [[PKG, { build: { ...BUILD, nsis: { deleteAppDataOnUninstall: true } } }], /build\.nsis\.deleteAppDataOnUninstall is the kit's[^]*whether to remove settings and logs/],
        [[PKG, { build: { ...BUILD, nsis: { removeDefaultUninstallWelcomePage: true } } }], /build\.nsis\.removeDefaultUninstallWelcomePage is the kit's/],
        [[PKG, { build: { ...BUILD, nsis: { installerSidebar: "build/sidebar.bmp" } } }], /build\.nsis\.installerSidebar is the kit's to set\. The kit makes the sidebar from build\.linux\.icon/],
        [[PKG, { build: { ...BUILD, nsis: { uninstallerSidebar: "build/sidebar.bmp" } } }], /build\.nsis\.uninstallerSidebar is the kit's to set/],
        [[PKG, { build: { ...BUILD, productName: 'The "App"' } }], /build\.productName must be/],
        [[PKG, { build: BUILD, contextMenu: "Convert" }], /contextMenu must be \{ label/],
        [[PKG, { build: BUILD, contextMenu: { label: "" } }], /contextMenu\.label must be/],
        [[PKG, { build: BUILD, contextMenu: { label: 'Open "it"' } }], /contextMenu\.label must be/],
        [[PKG, { build: BUILD, contextMenu: { label: "Convert with ".padEnd(49, "x") } }], /contextMenu\.label is 49 characters; the installer's line holds 48/],
        [[PKG, { build: BUILD, contextMenu: { label: "Open", verb: "open" } }], /contextMenu\.verb isn't an option/],
        [[PKG, { build: BUILD, contextMenu: { label: "Open", folders: "yes" } }], /contextMenu\.folders must be/],
        [[PKG, { build: BUILD, contextMenu: { label: "Open", args: ["upload"] } }], /contextMenu\.args must be switches/],
        [[PKG, { build: BUILD, contextMenu: { label: "Open", args: ["--x\" & del"] } }], /contextMenu\.args must be switches/],
        [[PKG, { build: BUILD, fileTypes: [{ name: "-Audio", ext: ["mp3"] }] }], /"-Audio" can't start with - or !/],
        [[PKG, { build: BUILD, fileTypes: [{ name: "!Audio", ext: ["mp3"] }] }], /"!Audio" can't start with - or !/],
    ];
    for (const [args, error] of cases) {
        assert.throws(() => config(...args), error, JSON.stringify(args[1]));
    }
    assert.ok(LINUX_CATEGORIES.includes("AudioVideo") && LINUX_CATEGORIES.includes("Network"));
    // The tree scrolls, so any number of groups and types fit.
    assert.doesNotThrow(() => config(PKG, { build: BUILD, fileTypes: Array.from({ length: 6 }, (_, i) => ({ name: `G${i}`, ext: Array.from({ length: 9 }, (_, j) => `t${i}x${j}`), mimeTypes: Object.fromEntries(Array.from({ length: 9 }, (_, j) => [`t${i}x${j}`, "text/plain"])) })) }));
});

/** File Converter's file types, the most an app has. */
const DFC_TYPES = [
    { name: "Audio File", ext: ["mp3", "wav", "flac", "ogg", "aac", "m4a", "opus", "wma"] },
    { name: "Video File", ext: ["mp4", "mkv", "webm", "avi", "mov", "wmv", "flv"] },
    { name: "Image File", ext: ["jpg", "jpeg", "png", "webp", "gif", "bmp", "tiff"] },
];

test("the installer: with no file types and no right-click entry, it asks only about the shortcuts, and upgrades an install for everyone in place", () => {
    const script = installerScript({ productName: "App", fileTypes: [] });
    assert.match(script, /!macro customInstallMode[\s\S]*\$hasPerMachineInstallation == "1"[\s\S]*StrCpy \$isForceMachineInstall "1"/);
    assert.match(script, /MUI_HEADER_TEXT "Shortcuts" "Choose where App appears\."/);
    assert.match(script, /"Add a desktop shortcut"[\s\S]*"Add a Start menu shortcut"/);
    assert.doesNotMatch(script, /right-click|MUI_PAGE_COMPONENTS|SectionGroup|SectionSetText|INSTALL_SECTION_ID|Software\\Classes/);
    // Its uninstall still takes the updater's cache, and nothing else of its own but the app's data when asked.
    assert.match(script, /!macro customUnInstall\r\n  \$\{ifNot\} \$\{isUpdated\}\r\n    ClearErrors\r\n    \$\{GetParameters\} \$R0\r\n    \$\{GetOptions\} \$R0 "--delete-app-data"/);
    assert.match(script, /!ifdef APP_INSTALLER_STORE_FILE/);
    // The uninstaller is built from it too, and makensis -WX fails on anything it doesn't use.
    assert.match(script, /!ifndef BUILD_UNINSTALLER/);
});

test("the installer: Choose File Types is a Components page, a branch per group with a box per extension, all ticked unless an earlier install's choices say not", () => {
    const script = installerScript({ productName: "Diamond File Converter", description: "Converts files", fileTypes: DFC_TYPES, contextMenu: { label: "Convert with Diamond File Converter", folders: true, args: [] } });
    const page = script.slice(script.indexOf("!macro customPageAfterChangeDir"), script.indexOf("Page custom KitShortcutsPage"));
    assert.match(page, /!define MUI_COMPONENTSPAGE_NODESC\r\n  !define MUI_PAGE_HEADER_TEXT "Choose File Types"\r\n  !define MUI_PAGE_HEADER_SUBTEXT "Choose which files Diamond File Converter opens\."/);
    assert.match(page, /MUI_COMPONENTSPAGE_TEXT_TOP "Add Diamond File Converter to Open With[^"]*It opens them by default only where you haven't already chosen an app/);
    assert.match(page, /!define MUI_COMPONENTSPAGE_TEXT_COMPLIST "Select file types:"/);
    assert.match(page, /!define MUI_PAGE_CUSTOMFUNCTION_PRE KitFileTypesPage\r\n  !insertmacro MUI_PAGE_COMPONENTS/);
    // Each group a branch, expanded, as the app names it; each extension an empty section, its tick read when installing.
    let i = 0;
    for (const group of DFC_TYPES) {
        const sections = group.ext.map((ext) => `    Section ".${ext}" KitFileType${i++}\r\n    SectionEnd\r\n`).join("");
        assert.ok(page.includes(`  SectionGroup /e "${group.name}"\r\n${sections}  SectionGroupEnd`), group.name);
    }
    // An update (--updated) never shows it.
    assert.match(page, /Function KitFileTypesPage\r\n    \$\{if\} \$\{isUpdated\}\r\n      Abort/);
    const init = script.slice(script.indexOf("!macro customInit"), script.indexOf("!macro customInstall\r\n"));
    const install = script.slice(script.indexOf("!macro customInstall\r\n"), script.indexOf("!macro customUnInstall"));
    const exts = DFC_TYPES.flatMap((group) => group.ext);
    exts.forEach((ext, n) => {
        // The last install's choice, else ticked; then /FILETYPES=; then the box.
        assert.ok(init.includes(`ReadRegStr $R2 SHELL_CONTEXT "\${INSTALL_REGISTRY_KEY}" "KitFileType.${ext}"`), ext);
        assert.ok(init.includes(`Push ",${ext},"\r\n    Call KitListHas\r\n    Pop $R2`), ext);
        assert.ok(init.includes(`!insertmacro SelectSection \${KitFileType${n}}\r\n  \${else}\r\n    !insertmacro UnselectSection \${KitFileType${n}}`), ext);
        // Read when installing, and kept for the next install.
        assert.ok(install.includes(`\${if} \${SectionIsSelected} \${KitFileType${n}}\r\n    WriteRegStr SHELL_CONTEXT "\${INSTALL_REGISTRY_KEY}" "KitFileType.${ext}" "1"`), ext);
        assert.ok(install.includes(`WriteRegStr SHELL_CONTEXT "\${INSTALL_REGISTRY_KEY}" "KitFileType.${ext}" "0"`), ext);
    });
    assert.match(init, /\$\{GetOptions\} \$R0 "\/FILETYPES=" \$R1/);
    assert.doesNotMatch(page, /Tick All|Untick All|NSD_CreateLabel/);
});

test("the installer: electron-builder's own section has no box in the tree, and a build where it moved fails", () => {
    assert.equal(sectionCount(DFC_TYPES), 3 * 2 + 22);
    assert.equal(sectionCount([{ name: "Text File", ext: ["txt", "md"] }, { name: "Data File", ext: ["json", "csv"] }]), 8);
    const script = installerScript({ productName: "App", fileTypes: DFC_TYPES });
    // Hidden at init, by the index it will have: the kit's sections come first.
    assert.match(script, /!macro customInit\r\n  \$\{GetParameters\} \$R0\r\n  SectionSetText 28 ""/);
    // Inside it, where electron-builder has named it: anything else stops makensis.
    assert.match(script, /!macro customInstall\r\n  !if \$\{INSTALL_SECTION_ID\} != 28\r\n    !error "electron-kit: electron-builder's install section is \$\{INSTALL_SECTION_ID\}, not 28[^"]*"\r\n  !endif/);
});

test("the installer: Shortcuts & Right-Click Menu has a ticked box each, kept with the install, with a switch each for a silent install", () => {
    const script = installerScript({ productName: "Diamond File Converter", fileTypes: DFC_TYPES, contextMenu: { label: "Convert with Diamond File Converter", folders: true, args: [] } });
    const page = script.slice(script.indexOf("Function KitShortcutsPage"), script.indexOf("Function KitListHas"));
    assert.match(page, /^Function KitShortcutsPage\r\n    \$\{if\} \$\{isUpdated\}\r\n      Abort\r\n    \$\{endIf\}\r\n    !insertmacro MUI_HEADER_TEXT "Shortcuts && Right-Click Menu" "Choose where Diamond File Converter appears\."/);
    for (const [name, label, row] of [["KitDesktop", "Add a desktop shortcut", 0], ["KitStartMenu", "Add a Start menu shortcut", 14], ["KitMenu", 'Add $\\"Convert with Diamond File Converter$\\" to the right-click menu', 28]]) {
        assert.ok(page.includes(`\${NSD_CreateCheckbox} 0u ${row}u 100% 10u "${label}"\r\n    Pop $${name}Box\r\n    \${if} $${name} == "1"\r\n      \${NSD_Check} $${name}Box`), name);
        assert.ok(page.includes(`\${NSD_GetState} $${name}Box $${name}`), name);
    }
    const init = script.slice(script.indexOf("!macro customInit"), script.indexOf("!macro customInstall\r\n"));
    for (const [name, value, option] of [["KitDesktop", "KitDesktopShortcut", "/NODESKTOPSHORTCUT"], ["KitStartMenu", "KitStartMenuShortcut", "/NOSTARTMENUSHORTCUT"], ["KitMenu", "KitContextMenu", "/NOCONTEXTMENU"]]) {
        assert.ok(init.includes(`ReadRegStr $${name} SHELL_CONTEXT "\${INSTALL_REGISTRY_KEY}" "${value}"\r\n  \${if} \${Errors}\r\n    StrCpy $${name} "1"`), name);
        assert.ok(init.includes(`\${GetOptions} $R0 "${option}" $R1\r\n  \${ifNot} \${Errors}\r\n    StrCpy $${name} "0"`), option);
    }
    // electron-builder's own switch means the same.
    assert.match(init, /\$\{if\} \$\{isNoDesktopShortcut\}\r\n    StrCpy \$KitDesktop "0"/);
    const install = script.slice(script.indexOf("!macro customInstall\r\n"), script.indexOf("!macro customUnInstall"));
    assert.match(install, /WriteRegStr SHELL_CONTEXT "\$\{INSTALL_REGISTRY_KEY\}" "KitDesktopShortcut" "\$KitDesktop"/);
    assert.match(install, /WriteRegStr SHELL_CONTEXT "\$\{INSTALL_REGISTRY_KEY\}" "KitStartMenuShortcut" "\$KitStartMenu"/);
});

test("the installer: each shortcut is made or taken away to match its box, an update never makes one, and Run starts the app without a Start menu shortcut", () => {
    const script = installerScript({ productName: "App", fileTypes: [] });
    const install = script.slice(script.indexOf("!macro customInstall\r\n"), script.indexOf("!macro customUnInstall"));
    for (const [choice, link] of [["$KitDesktop", "$newDesktopLink"], ["$KitStartMenu", "$newStartMenuLink"]]) {
        const start = install.indexOf(`\${if} ${choice} == "1"`);
        const block = install.slice(start, install.indexOf("\r\n  ${endIf}\r\n", start));
        const [ticked, unticked] = block.split("\r\n  ${else}\r\n");
        // Made as electron-builder makes it, only when missing, and never by an update.
        assert.ok(ticked.includes(`\${ifNot} \${isUpdated}\r\n    \${andIfNot} \${FileExists} "${link}"`), choice);
        assert.ok(ticked.includes(`CreateShortCut "${link}" "$appExe" "" "$appExe" 0 "" "" "\${APP_DESCRIPTION}"`), choice);
        assert.ok(ticked.includes(`WinShell::SetLnkAUMI "${link}" "\${APP_ID}"`), choice);
        // Taken away, except by an update that kept the shortcuts as they were.
        assert.ok(unticked.includes(`\${ifNot} \${isUpdated}\r\n    \${orIf} $keepShortcuts == "false"\r\n      WinShell::UninstShortcut "${link}"\r\n      Delete "${link}"`), choice);
    }
    // The house's Start menu folder: made when needed, taken away only if it's empty.
    assert.match(install, /CreateDirectory "\$SMPROGRAMS\\\$\{MENU_FILENAME\}"/);
    assert.match(install, /RMDir "\$SMPROGRAMS\\\$\{MENU_FILENAME\}"/);
    assert.doesNotMatch(install, /RMDir \/r/);
    assert.match(install, /\$\{if\} \$\{FileExists\} "\$newStartMenuLink"\r\n    StrCpy \$launchLink "\$newStartMenuLink"\r\n  \$\{else\}\r\n    StrCpy \$launchLink "\$appExe"/);
});

test("the installer: a ticked type is in Open With and Default apps, the default only where there's none; an unticked one is taken away", () => {
    const script = installerScript({ productName: "Diamond File Converter", fileTypes: [{ name: "Audio File", ext: ["mp3"] }] });
    const install = script.slice(script.indexOf("!macro customInstall\r\n"), script.indexOf("!macro customUnInstall"));
    const [ticked, unticked] = install.split("  ${else}\r\n");
    assert.match(ticked, /WriteRegStr SHELL_CONTEXT "Software\\Classes\\DiamondFileConverter\.mp3\\shell\\open\\command" "" '"\$appExe" "%1"'/);
    assert.match(ticked, /WriteRegStr SHELL_CONTEXT "Software\\Classes\\\.mp3\\OpenWithProgids" "DiamondFileConverter\.mp3" ""/);
    assert.match(ticked, /WriteRegStr SHELL_CONTEXT "Software\\Diamond Digital Development\\DiamondFileConverter\\Capabilities\\FileAssociations" "\.mp3" "DiamondFileConverter\.mp3"/);
    // The default: only once HKCR has none, or one naming a type no app has.
    assert.match(ticked, /ReadRegStr \$R9 HKCR "\.mp3" ""[\s\S]*EnumRegKey \$R7 HKCR "\$R9" 0[\s\S]*\$\{if\} \$R9 == ""\r\n      WriteRegStr SHELL_CONTEXT "Software\\Classes\\\.mp3" "" "DiamondFileConverter\.mp3"/);
    assert.match(unticked, /DeleteRegValue SHELL_CONTEXT "Software\\Classes\\\.mp3\\OpenWithProgids" "DiamondFileConverter\.mp3"/);
    assert.match(unticked, /\$\{if\} \$R9 == "DiamondFileConverter\.mp3"\r\n      DeleteRegValue SHELL_CONTEXT "Software\\Classes\\\.mp3" ""/);
    assert.match(unticked, /DeleteRegKey SHELL_CONTEXT "Software\\Classes\\DiamondFileConverter\.mp3"/);
    assert.match(install, /WriteRegStr SHELL_CONTEXT "Software\\RegisteredApplications" "Diamond File Converter" "Software\\Diamond Digital Development\\DiamondFileConverter\\Capabilities"/);
    assert.match(install, /SHChangeNotify/);
    // Never written for every user behind the chosen scope's back, and never another app's values.
    assert.doesNotMatch(script, /(WriteRegStr|DeleteRegKey|DeleteRegValue) HKCR/);
    assert.doesNotMatch(script, /DeleteRegKey \/ifempty SHELL_CONTEXT "Software\\Classes/);
});

test("the installer: uninstalling takes everything away, but not when an update uninstalls the version before it", () => {
    const script = installerScript({ productName: "App", fileTypes: [{ name: "Text File", ext: ["txt"] }], contextMenu: { label: "Open with App", folders: true } });
    const uninstall = script.slice(script.indexOf("!macro customUnInstall"));
    assert.match(uninstall, /^!macro customUnInstall\r\n  \$\{ifNot\} \$\{isUpdated\}\r\n/);
    for (const removed of [
        'DeleteRegKey SHELL_CONTEXT "Software\\Classes\\App.txt"',
        'DeleteRegValue SHELL_CONTEXT "Software\\RegisteredApplications" "App"',
        'DeleteRegKey SHELL_CONTEXT "Software\\Diamond Digital Development\\App"',
        'DeleteRegKey SHELL_CONTEXT "Software\\Classes\\*\\shell\\App"',
        'DeleteRegKey SHELL_CONTEXT "Software\\Classes\\Directory\\shell\\App"',
    ]) {
        assert.ok(uninstall.includes(removed), removed);
    }
    // The updater's cache, in the person's own app data, and only a folder named for it.
    assert.match(uninstall, /SetShellVarContext current[\s\S]*\$\{GetParent\} "\$LOCALAPPDATA\\\$\{APP_INSTALLER_STORE_FILE\}" \$R0[\s\S]*\$\{if\} \$R1 == "-updater"\r\n        RMDir \/r "\$R0"[\s\S]*SetShellVarContext all[\s\S]*  \$\{endIf\}\r\n!macroend/);
});

test("the installer: an app that takes any file asks only about its shortcuts and right-click entry, on files, with its switches", () => {
    const script = installerScript({ productName: "Dropgate Client", fileTypes: [], contextMenu: { label: "Share with Dropgate", folders: false, args: ["--upload"] } });
    assert.match(script, /MUI_HEADER_TEXT "Shortcuts && Right-Click Menu" "Choose where Dropgate Client appears\."/);
    assert.doesNotMatch(script, /Choose File Types|KitListHas|KitFileType|FILETYPES|RegisteredApplications|Directory\\shell|SectionGroup|MUI_PAGE_COMPONENTS|SectionSetText/);
    assert.match(script, /WriteRegStr SHELL_CONTEXT "Software\\Classes\\\*\\shell\\DropgateClient\\command" "" '"\$appExe" "%1" --upload'/);
    assert.match(script, /WriteRegStr SHELL_CONTEXT "Software\\Classes\\\*\\shell\\DropgateClient" "MultiSelectModel" "Player"/);
    assert.match(script, /"Add \$\\"Share with Dropgate\$\\" to the right-click menu"/);
});

test("the installer: text from the app is kept as text in NSIS's strings", () => {
    assert.equal(nsisString('Say "hi" for $5\nnow `x`'), 'Say $\\"hi$\\" for $$5 now $\\`x$\\`');
    const script = installerScript({ productName: "R&D $App", fileTypes: [{ name: "Notes & Text", ext: ["txt"] }], contextMenu: { label: "Open in R&D" } });
    // The tree shows a group's name as it is; a box's label would underline the letter after &.
    assert.match(script, /SectionGroup \/e "Notes & Text"/);
    assert.match(script, /"Add \$\\"Open in R&&D\$\\" to the right-click menu"/);
    assert.match(script, /Choose which files R&D \$\$App opens\./);
    // Its registry keys keep letters and numbers only.
    assert.match(script, /Software\\Classes\\RDApp\.txt/);
});

test("the installer: it opens on a welcome page naming what it asks, which an update never shows", () => {
    const welcome = (script) => script.slice(script.indexOf("!macro customWelcomePage"), script.indexOf("!macro customUnWelcomePage"));
    const dfc = welcome(installerScript({ productName: "Diamond File Converter", fileTypes: DFC_TYPES, contextMenu: { label: "Convert with Diamond File Converter" } }));
    assert.match(dfc, /!define MUI_WELCOMEPAGE_TITLE "Welcome to Diamond File Converter Setup"/);
    assert.ok(dfc.includes(`!define MUI_WELCOMEPAGE_TEXT "This installs Diamond File Converter \${VERSION} on your computer. You'll choose who it's for, the files it opens and its shortcuts.$\\r$\\n$\\r$\\nClick Next to continue."`));
    assert.match(dfc, /!define MUI_PAGE_CUSTOMFUNCTION_PRE KitWelcomePage\r\n  !insertmacro MUI_PAGE_WELCOME/);
    assert.match(dfc, /Function KitWelcomePage\r\n    \$\{if\} \$\{isUpdated\}\r\n      Abort/);
    // An app with no file types doesn't ask which files it opens.
    const dropgate = welcome(installerScript({ productName: "Dropgate Client", fileTypes: [], contextMenu: { label: "Share with Dropgate" } }));
    assert.match(dropgate, /You'll choose who it's for and its shortcuts\./);
    // Labels: & would underline the next letter.
    assert.match(welcome(installerScript({ productName: "R&D $App", fileTypes: [] })), /"Welcome to R&&D \$\$App Setup"/);
});

test("the uninstaller: its welcome page has an unticked \"Also remove settings and logs\" box under the text, read when it's left", () => {
    const script = installerScript({ productName: "App", fileTypes: [] });
    const page = script.slice(script.indexOf("!macro customUnWelcomePage"), script.indexOf("!macro customPageAfterChangeDir"));
    assert.match(page, /!define MUI_WELCOMEPAGE_TITLE "Uninstall App"/);
    assert.match(page, /!define MUI_WELCOMEPAGE_TEXT "This removes App from your computer\. Close it first if it's open\."/);
    assert.match(page, /!define MUI_PAGE_CUSTOMFUNCTION_SHOW un\.KitUnWelcomeShow\r\n  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE un\.KitUnWelcomeLeave\r\n  !insertmacro MUI_UNPAGE_WELCOME/);
    const show = page.slice(page.indexOf("Function un.KitUnWelcomeShow"), page.indexOf("Function un.KitUnWelcomeLeave"));
    // The text cut to the lines it takes, then the box, then the page's last line, each a line apart, on the page's background.
    assert.match(show, /user32::DrawText\(p r5, t r7, i -1, p r0, i 0x410\) i \.r7[\s\S]*SetWindowPos\(p \$mui\.WelcomePage\.Text, p 0, i 0, i 0, i r3, i r7/);
    assert.match(show, /\$\{NSD_CreateCheckbox\} 0 0 195u 10u "Also remove settings and logs"\r\n    Pop \$KitRemoveDataBox\r\n    SetCtlColors \$KitRemoveDataBox "\$\{MUI_TEXTCOLOR\}" "\$\{MUI_BGCOLOR\}"/);
    assert.match(show, /\$\{NSD_CreateLabel\} 0 0 195u 10u "Click Next to continue\."/);
    assert.doesNotMatch(show, /NSD_Check/);
    // Every register it uses is given back.
    for (let n = 0; n <= 9; n++) assert.ok(show.includes(`Push $${n}`) && show.includes(`Pop $${n}`), `$${n}`);
    assert.match(page, /Function un\.KitUnWelcomeLeave\r\n    \$\{NSD_GetState\} \$KitRemoveDataBox \$KitRemoveData/);
});

test("the uninstaller: the box ticked, or --delete-app-data, removes the app's data where electron-builder would; never on an update", () => {
    const script = installerScript({ productName: "App", fileTypes: [{ name: "Text File", ext: ["txt"] }] });
    const uninstall = script.slice(script.indexOf("!macro customUnInstall"), script.indexOf("!macro KitRemoveFolder"));
    assert.match(uninstall, /^!macro customUnInstall\r\n  \$\{ifNot\} \$\{isUpdated\}\r\n/);
    assert.match(uninstall, /\$\{GetOptions\} \$R0 "--delete-app-data" \$R1\r\n    \$\{ifNot\} \$\{Errors\}\r\n      StrCpy \$KitRemoveData "1"/);
    // The person's own app data, even for everyone: the three folders electron-builder's --delete-app-data removes.
    assert.match(uninstall, /\$\{if\} \$KitRemoveData == "1"\r\n      \$\{if\} \$installMode == "all"\r\n        SetShellVarContext current/);
    for (const name of ["APP_FILENAME", "APP_PRODUCT_FILENAME", "APP_PACKAGE_NAME"]) {
        assert.ok(uninstall.includes(`!insertmacro KitRemoveFolder "$APPDATA\\\${${name}}"`), name);
    }
    assert.match(uninstall, /\$\{if\} \$installMode == "all"\r\n        SetShellVarContext all/);
    // Tried again for a moment while something still holds a file just deleted.
    const folder = script.slice(script.indexOf("!macro KitRemoveFolder"));
    assert.match(folder, /\$\{do\}\r\n    RMDir \/r "\$\{FOLDER\}"\r\n    \$\{ifNot\} \$\{FileExists\} "\$\{FOLDER\}\\\*\.\*"\r\n    \$\{orIf\} \$R2 >= 10\r\n      \$\{break\}[\s\S]*Sleep 500\r\n  \$\{loop\}/);
});

test("the uninstaller: the folders the app names in uninstall.alwaysRemove go on every uninstall, box ticked or not, in each of its data folders; never on an update", () => {
    const script = installerScript({ productName: "App", fileTypes: [], alwaysRemove: ["Location Data", "Cache $1"] });
    const uninstall = script.slice(script.indexOf("!macro customUnInstall"), script.indexOf("!macro KitRemoveFolder"));
    // Inside the update's check, and before (outside) the box's: nothing asks first.
    const always = uninstall.slice(0, uninstall.indexOf("    ClearErrors"));
    assert.match(always, /^!macro customUnInstall\r\n  \$\{ifNot\} \$\{isUpdated\}\r\n/);
    assert.doesNotMatch(always, /KitRemoveData/);
    // The person's own app data, even for everyone, as the box's removal is.
    assert.match(always, /    \$\{if\} \$installMode == "all"\r\n      SetShellVarContext current\r\n    \$\{endIf\}\r\n/);
    assert.match(always, /    \$\{if\} \$installMode == "all"\r\n      SetShellVarContext all\r\n    \$\{endIf\}\r\n$/);
    for (const name of ["Location Data", "Cache $$1"]) {
        assert.ok(always.includes(`    !insertmacro KitRemoveFolder "$APPDATA\\\${APP_FILENAME}\\${name}"`), name);
        assert.ok(always.includes(`    !ifdef APP_PRODUCT_FILENAME\r\n      !insertmacro KitRemoveFolder "$APPDATA\\\${APP_PRODUCT_FILENAME}\\${name}"\r\n    !endif`), name);
        assert.ok(always.includes(`    !ifdef APP_PACKAGE_NAME\r\n      !insertmacro KitRemoveFolder "$APPDATA\\\${APP_PACKAGE_NAME}\\${name}"\r\n    !endif`), name);
    }
    // The box's removal is as it was.
    assert.equal(uninstall.slice(uninstall.indexOf("    ClearErrors")), installerScript({ productName: "App", fileTypes: [] }).match(/    ClearErrors\r\n    \$\{GetParameters\}[\s\S]*?(?=!macro KitRemoveFolder)/)[0]);
    // Without it, no folder is removed unasked.
    assert.doesNotMatch(installerScript({ productName: "App", fileTypes: [] }), /KitRemoveFolder "\$APPDATA\\\$\{APP_FILENAME\}\\/);
});

test("config(): uninstall.alwaysRemove reaches the installer; a name that isn't one folder directly in the app's data is refused before anything is written", () => {
    const built = config(PKG, { build: BUILD, uninstall: { alwaysRemove: ["Location Data"] } });
    assert.ok(fs.readFileSync(built.nsis.include, "utf8").includes('!insertmacro KitRemoveFolder "$APPDATA\\${APP_FILENAME}\\Location Data"'));
    assert.doesNotThrow(() => config(PKG, { build: BUILD, uninstall: { alwaysRemove: [] } }));
    assert.doesNotThrow(() => config(PKG, { build: BUILD, uninstall: { alwaysRemove: ["GPUCache", ".cache", "a..b"] } }));

    const MARK = "kit-refused-folder";
    const cases = [
        [{ alwaysRemove: "Location Data" }, /uninstall\.alwaysRemove must be a list of folders/],
        [["Location Data"], /uninstall must be \{ alwaysRemove \}/],
        [null, /uninstall must be \{ alwaysRemove \}/],
        [{ alwaysRemove: [MARK], keep: [] }, /uninstall\.keep isn't an option\. It takes alwaysRemove\./],
        [{ alwaysRemove: [""] }, /alwaysRemove\[0\] must be a folder's name/],
        [{ alwaysRemove: ["  "] }, /alwaysRemove\[0\] must be a folder's name/],
        [{ alwaysRemove: [7] }, /alwaysRemove\[0\] must be a folder's name/],
        [{ alwaysRemove: [`${MARK}\\Data`] }, /alwaysRemove\[0\], "kit-refused-folder\\\\Data", must be one folder directly in the app's data[^]*no \\ or \//],
        [{ alwaysRemove: [`Location Data/${MARK}`] }, /must be one folder directly in the app's data/],
        [{ alwaysRemove: ["ok", ".."] }, /alwaysRemove\[1\], "\.\.", must be one folder directly/],
        [{ alwaysRemove: ["."] }, /must be one folder directly/],
        [{ alwaysRemove: [`..\\${MARK}`] }, /must be one folder directly/],
        [{ alwaysRemove: [`C:\\${MARK}`] }, /must be one folder directly/],
        [{ alwaysRemove: [`C:${MARK}`] }, /must be one folder directly/],
        [{ alwaysRemove: [`\\\\server\\${MARK}`] }, /must be one folder directly/],
        [{ alwaysRemove: [`/${MARK}`] }, /must be one folder directly/],
        [{ alwaysRemove: [`${MARK}"`] }, /isn't a name Windows gives a folder/],
        [{ alwaysRemove: [`${MARK}*`] }, /isn't a name Windows gives a folder/],
        [{ alwaysRemove: [`${MARK}\n`] }, /isn't a name Windows gives a folder/],
        [{ alwaysRemove: [`${MARK}.`] }, /isn't a name Windows gives a folder/],
        [{ alwaysRemove: [` ${MARK}`] }, /isn't a name Windows gives a folder/],
        [{ alwaysRemove: ["NUL"] }, /isn't a name Windows gives a folder/],
        [{ alwaysRemove: ["com1.txt"] }, /isn't a name Windows gives a folder/],
        [{ alwaysRemove: [MARK, MARK.toUpperCase()] }, /alwaysRemove\[1\]: "KIT-REFUSED-FOLDER" is listed twice/],
    ];
    for (const [uninstall, error] of cases) {
        assert.throws(() => config(PKG, { build: BUILD, uninstall }), error, JSON.stringify(uninstall));
    }
    // Nothing was written for a refused config: no include anywhere names the folder.
    for (const file of fs.readdirSync(INSTALLER_DIR).filter((name) => name.endsWith(".nsh"))) {
        assert.ok(!fs.readFileSync(path.join(INSTALLER_DIR, file), "utf8").includes(MARK), file);
    }
});

test("config(): the installer's sidebar is made from build.linux.icon in the app's --accent, the same image for the uninstaller", () => {
    const built = config(PKG, { build: BUILD });
    assert.equal(built.nsis.uninstallerSidebar, built.nsis.installerSidebar);
    const bmp = fs.readFileSync(built.nsis.installerSidebar);
    assert.equal(bmp.toString("latin1", 0, 2), "BM");
    assert.equal(bmp.readInt32LE(18), WIDTH);
    assert.equal(bmp.readInt32LE(22), HEIGHT);
    assert.equal(bmp.readUInt16LE(28), 24);
    // The demo's accent is blue: the background is blue, and the icon in the middle is the green disc.
    const [r, g, b] = bmpPixel(bmp, 4, 4);
    assert.ok(b > r && b > g, `the corner is ${[r, g, b]}`);
    assert.deepEqual(bmpPixel(bmp, WIDTH / 2, HEIGHT / 2), [32, 134, 55]);
    // The same icon and accent always make the same file.
    assert.equal(config(PKG, { build: BUILD }).nsis.installerSidebar, built.nsis.installerSidebar);
});

test("config(): sidebar.colour takes the icon's own colour (\"logo\") or a fixed one", () => {
    const corner = (options) => bmpPixel(fs.readFileSync(config(PKG, { build: BUILD, ...options }).nsis.installerSidebar), 4, 4);
    const accent = corner({});
    assert.deepEqual(corner({ sidebar: { colour: "accent" } }), accent);
    // The icon is green, so "logo" is green.
    const [r, g, b] = corner({ sidebar: { colour: "logo" } });
    assert.ok(g > r && g > b, `the corner is ${[r, g, b]}`);
    const red = corner({ sidebar: { colour: "#C0392B" } });
    assert.ok(red[0] > red[1] && red[0] > red[2], `the corner is ${red}`);
    assert.deepEqual(corner({ sidebar: { colour: "#c0392b" } }), red);
});

test("config() refuses an icon the sidebar can't be made from, and a colour it doesn't take", () => {
    fs.writeFileSync(path.join(APP_DIR, "src", "grey.png"), encodePng(discIcon(32, [128, 128, 128])));
    fs.writeFileSync(path.join(APP_DIR, "src", "app16.png"), encodePng(discIcon(8, [255, 0, 0]), { depth: 16 }));
    fs.writeFileSync(path.join(APP_DIR, "src", "app.ico"), "not a png");
    const linux = (icon) => ({ ...BUILD, linux: { ...BUILD.linux, icon } });
    const cases = [
        [{ build: { ...BUILD, linux: { category: "AudioVideo" } } }, /build\.linux\.icon must be the app's icon as a PNG/],
        [{ build: linux("src/app.ico") }, /build\.linux\.icon must be the app's icon as a PNG/],
        [{ build: linux("src/missing.png") }, /build\.linux\.icon, src\/missing\.png, can't be read \(ENOENT\)/],
        [{ build: linux("src/app16.png") }, /build\.linux\.icon, src\/app16\.png, has 16 bits a channel; the sidebar reads 8\. Save it again as an 8-bit RGBA PNG/],
        [{ build: linux("src/grey.png"), sidebar: { colour: "logo" } }, /src\/grey\.png, has no colour to take: it's all white, black or grey/],
        [{ build: BUILD, sidebar: "logo" }, /sidebar must be \{ colour \}/],
        [{ build: BUILD, sidebar: { color: "logo" } }, /sidebar\.color isn't an option\. It takes colour/],
        [{ build: BUILD, sidebar: { colour: "blue" } }, /sidebar\.colour is "blue"; it's "accent"/],
        [{ build: BUILD, sidebar: { colour: "#fff" } }, /sidebar\.colour is "#fff"/],
    ];
    for (const [options, error] of cases) {
        assert.throws(() => config(PKG, options), error, JSON.stringify(options));
    }
    // A grey icon is fine on the accent.
    assert.doesNotThrow(() => config(PKG, { build: linux("src/grey.png") }));
    // With no accent.css, the accent can't be the colour, but another can.
    const accent = path.join(APP_DIR, "src", "styles", "accent.css");
    const kept = fs.readFileSync(accent);
    fs.rmSync(accent);
    try {
        assert.throws(() => config(PKG, { build: BUILD }), /--accent, from src\/styles\/accent\.css, which isn't there\. Give sidebar: \{ colour: "logo" \}/);
        assert.doesNotThrow(() => config(PKG, { build: BUILD, sidebar: { colour: "#208637" } }));
    } finally {
        fs.writeFileSync(accent, kept);
    }
});

test("config() writes to a folder of the user's own: the kit's under the temp folder, or a new one when that can't be written to", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "kit-output-"));
    try {
        const dir = path.join(base, "diamonddigitaldev-electron-kit");
        assert.equal(outputDir(dir), dir);
        assert.equal(outputDir(dir), dir, "used again, once made");
        assert.deepEqual(fs.readdirSync(dir), [], "the probe is cleaned up");

        // A file where the folder would be: it can't be made, so a new folder is.
        const blocked = path.join(base, "blocked");
        fs.writeFileSync(blocked, "");
        const instead = outputDir(blocked);
        assert.notEqual(instead, blocked);
        assert.match(path.basename(instead), /^blocked-/);
        assert.ok(fs.statSync(instead).isDirectory());

        // A folder that can't be written to, as one another user made in a shared /tmp is.
        // (Root writes anywhere, and Windows ignores the mode, so it's tried as a plain user on Linux.)
        if (process.platform !== "win32" && process.getuid() !== 0) {
            const locked = path.join(base, "locked");
            fs.mkdirSync(locked, { mode: 0o555 });
            const other = outputDir(locked);
            assert.notEqual(other, locked);
            fs.writeFileSync(path.join(other, "x"), "");
            fs.chmodSync(locked, 0o755);
        }
    } finally {
        // The new folders are beside the ones asked for, so in base too.
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test("assertBuildExtendsKit() takes the config itself, or a package.json whose build holds it", () => {
    assert.doesNotThrow(() => assertBuildExtendsKit(config(PKG, { build: BUILD })));
    assert.throws(() => assertBuildExtendsKit(BUILD), /must name/);
});

test("assertBuildExtendsKit() fails a config that doesn't extend the base, turns its channel files off, or has nowhere to update from", () => {
    const good = { build: { extends: KIT_BASE, publish: { provider: "github" } } };
    assert.doesNotThrow(() => assertBuildExtendsKit(good));
    assert.doesNotThrow(() => assertBuildExtendsKit({ build: { ...good.build, extends: ["other.json", `node_modules/${KIT_BASE}`] } }));
    for (const [pkg, error] of [
        [{}, /must name "@diamonddigitaldev\/electron-kit\/builder\/base\.json"/],
        [{ build: { publish: {} } }, /must name/],
        [{ build: { ...good.build, extends: "base.json" } }, /must name/],
        [{ build: { ...good.build, generateUpdatesFilesForAllChannels: false } }, /must stay on/],
        [{ build: { extends: KIT_BASE } }, /build\.publish must name/],
    ]) {
        assert.throws(() => assertBuildExtendsKit(pkg), error, JSON.stringify(pkg));
    }
});
