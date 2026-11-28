"use strict";

// The updater (main/updater.js), against the real electron-updater and a local
// update server (helpers/update-server.js): each channel, the saved channel
// winning, never a downgrade, the channel set before allowDowngrade, a
// mis-tagged release refused, both download modes and the dot, no ID of the
// install (the fixed x-user-staging-id, no .updaterId), no request the app
// didn't ask for, and the proxy the app sets (kept until electron-updater
// loads, applied in order, a check waiting for it). Then how kit.start()
// wires it: the updates option, app.isPackaged, the channels, setProxy().

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { createUpdater, checkUpdates, checkProxy, applyChannel, withoutInstallId, checkFailureOf, updaterLogger, STAGING_ID, LAUNCH_CHECK_DELAY } = require("../main/updater");
const { createLog } = require("../main/log");
const { createSettings } = require("../main/store");
const { startUpdateServer, realAutoUpdater } = require("./helpers/update-server");
const { loadMain, appPage, fakeAutoUpdater } = require("./helpers/main");
const { INVOKE, PUSH } = require("../main/channels");

/** Settings kept in memory: `data` is what's on disk. */
function memorySettings(stored = {}) {
    const data = { settings: stored };
    const settings = createSettings({
        open: () => ({
            get: (key) => structuredClone(data[key]),
            set: (key, value) => {
                data[key] = structuredClone(value);
            },
        }),
    });
    return { settings, data };
}

/**
 * A stand-in for electron-updater's session (its netSession, which under
 * plain Node has no Electron to make): records each setProxy() and
 * closeAllConnections() in `calls`, with how many requests the server had
 * seen by then (`seen()`). hold() makes the next setProxy() wait until the
 * function it returns is called.
 */
function fakeNetSession(seen = () => 0) {
    const calls = [];
    let held = null;
    return {
        calls,
        hold() {
            let release;
            held = new Promise((resolve) => (release = resolve));
            return release;
        },
        async setProxy(config) {
            calls.push({ call: "setProxy", config, seen: seen() });
            const wait = held;
            held = null;
            await wait;
        },
        async closeAllConnections() {
            calls.push({ call: "closeAllConnections", seen: seen() });
        },
    };
}

/**
 * The kit's updater for an app at `version`, packaged, driving the real
 * electron-updater at an update server holding `channels`. Started, with its
 * launch check scheduled but not run. proxy: what the app gives
 * kit.updater.setProxy() before the updater starts; netSession is the
 * stand-in session it's applied to.
 */
async function updaterFor({ version, channels, stored = {}, isPackaged = true, options = { checkOnLaunch: true }, online = true, before = () => {}, proxy }, t) {
    const server = await startUpdateServer(channels);
    t.after(() => server.close());
    const { autoUpdater, dir } = realAutoUpdater({ version, url: server.url });
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const netSession = fakeNetSession(() => server.requests.length);
    Object.defineProperty(autoUpdater, "netSession", { get: () => netSession });
    const { settings, data } = memorySettings(stored);
    const sent = [];
    const scheduled = [];
    const logged = [];
    let loads = 0;
    // What an earlier version left in userData, before the updater starts.
    before(dir);
    const updater = createUpdater({
        options,
        app: { isPackaged, getVersion: () => version },
        settings,
        send: (status) => sent.push(status),
        load: () => {
            loads++;
            return autoUpdater;
        },
        schedule: (run, ms) => scheduled.push({ run, ms }),
        log: { warn: (...args) => logged.push(args.join(" ")), info: (...args) => logged.push(args.join(" ")) },
        isOnline: () => online,
    });
    const proxied = proxy === undefined ? null : updater.setProxy(proxy);
    updater.start();
    return { updater, server, autoUpdater, netSession, proxied, settings, data, sent, scheduled, logged, dir, loads: () => loads };
}

/** Wait for the updater to reach a state, from its pushes. */
async function reaches(sent, state) {
    for (let i = 0; i < 200; i++) {
        if (sent.at(-1)?.state === state) return sent.at(-1);
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail(`the updater never reached "${state}"; it's at ${JSON.stringify(sent.at(-1))}`);
}

// -- Channels ---------------------------------------------------------------

test("each channel reads its own file: Stable latest.yml, Beta beta.yml, Alpha alpha.yml", async (t) => {
    const releases = { latest: "2.1.0", beta: "2.2.0-beta.1", alpha: "2.3.0-alpha.1" };
    for (const [channel, file, offered] of [["stable", "latest.yml", "2.1.0"], ["beta", "beta.yml", "2.2.0-beta.1"], ["alpha", "alpha.yml", "2.3.0-alpha.1"]]) {
        const { updater, server } = await updaterFor({ version: "2.0.0", channels: releases, stored: { updateChannel: channel, autoDownloadUpdates: false } }, t);
        const status = await updater.check();
        assert.deepEqual(server.channelFiles(), [file], channel);
        assert.equal(status.state, "available", channel);
        assert.equal(status.version, offered, channel);
    }
});

test("with no channel saved, the running build's own is saved: alpha, beta, or stable for anything else", async (t) => {
    for (const [version, channel] of [["2.0.0-alpha.1", "alpha"], ["2.0.0-beta.2", "beta"], ["2.0.0-rc.1", "stable"], ["2.0.0", "stable"]]) {
        const { updater, server, data } = await updaterFor({ version, channels: {} }, t);
        assert.equal(data.settings.updateChannel, channel, version);
        await updater.check();
        assert.deepEqual(server.channelFiles(), [channel === "stable" ? "latest.yml" : `${channel}.yml`], version);
    }
});

test("the saved channel wins over the build's: a beta user on a finished release stays on Beta, and back", async (t) => {
    for (const [version, saved, file] of [["2.1.0", "beta", "beta.yml"], ["2.1.0-alpha.2", "stable", "latest.yml"], ["2.1.0-beta.1", "alpha", "alpha.yml"]]) {
        const { updater, server, data } = await updaterFor({ version, channels: {}, stored: { updateChannel: saved } }, t);
        await updater.check();
        assert.equal(data.settings.updateChannel, saved, "nothing overwrites the saved channel");
        assert.deepEqual(server.channelFiles(), [file], `${version} on ${saved}`);
    }
});

test("a change of channel checks again, in the new channel", async (t) => {
    const { updater, server, settings } = await updaterFor({ version: "2.0.0", channels: { latest: "2.0.0", beta: "2.1.0-beta.1" }, stored: { updateChannel: "stable", autoDownloadUpdates: false } }, t);
    assert.equal((await updater.check()).state, "none");
    const before = settings.get();
    settings.set({ updateChannel: "beta" });
    updater.settingsChanged({ updateChannel: "beta" }, before);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(server.channelFiles(), ["latest.yml", "beta.yml"]);
    assert.equal(updater.status().state, "available");
    assert.equal(updater.status().version, "2.1.0-beta.1");
});

// -- Never a downgrade, and the order that ensures it -----------------------

test("never a downgrade: an alpha user who moves to Stable keeps the alpha until a newer finished release", async (t) => {
    const { updater, server, autoUpdater } = await updaterFor({ version: "2.1.0-alpha.3", channels: { latest: "2.0.0" }, stored: { updateChannel: "stable" } }, t);
    const refused = [];
    autoUpdater.on("update-not-available", (info) => refused.push(info.version));
    const status = await updater.check();
    assert.equal(status.state, "none");
    assert.equal(status.dot, false);
    // electron-updater itself turned it down: the kit's own check didn't have to.
    assert.deepEqual(refused, ["2.0.0"]);
    assert.deepEqual(server.installers(), []);
});

test("channel is set before allowDowngrade, because electron-updater's channel setter turns downgrades back on", () => {
    const { autoUpdater, dir } = realAutoUpdater({ version: "2.0.0", url: "http://127.0.0.1:9/" });
    fs.rmSync(dir, { recursive: true, force: true });
    // The reason for the order: the real setter, on its own, allows downgrades.
    autoUpdater.allowDowngrade = false;
    autoUpdater.channel = "beta";
    assert.equal(autoUpdater.allowDowngrade, true, "electron-updater's channel setter no longer turns allowDowngrade on; the comment in updater.js can go");

    for (const channel of ["stable", "beta", "alpha"]) {
        applyChannel(autoUpdater, channel);
        assert.equal(autoUpdater.allowDowngrade, false, channel);
        assert.equal(autoUpdater.autoDownload, false, channel);
    }
    assert.deepEqual([autoUpdater.channel, autoUpdater.allowPrerelease], ["alpha", true]);
    applyChannel(autoUpdater, "stable");
    assert.deepEqual([autoUpdater.channel, autoUpdater.allowPrerelease], ["latest", false]);
});

// -- What's offered ---------------------------------------------------------

test("a mis-tagged release is refused: a beta put up as latest never reaches Stable, and nothing downloads", async (t) => {
    const { updater, server, autoUpdater } = await updaterFor({ version: "2.0.0", channels: { latest: "2.1.0-beta.1" }, stored: { updateChannel: "stable" } }, t);
    const libraryOffered = [];
    autoUpdater.on("update-available", (info) => libraryOffered.push(info.version));
    const status = await updater.check();
    // The generic server has no idea it's a beta, so electron-updater offers it: the kit's own check stops it.
    assert.deepEqual(libraryOffered, ["2.1.0-beta.1"]);
    assert.equal(status.state, "none");
    assert.equal(status.version, null);
    assert.deepEqual(server.installers(), [], "nothing is downloaded");
});

test("Beta refuses an alpha, even one put up in beta.yml", async (t) => {
    const { updater } = await updaterFor({ version: "2.0.0", channels: { beta: "2.1.0-alpha.1" }, stored: { updateChannel: "beta" } }, t);
    assert.equal((await updater.check()).state, "none");
});

test("the same version, or an older one, is up to date", async (t) => {
    for (const latest of ["2.0.0", "1.9.9"]) {
        const { updater } = await updaterFor({ version: "2.0.0", channels: { latest }, stored: { updateChannel: "stable" } }, t);
        assert.equal((await updater.check()).state, "none", latest);
    }
});

// -- The two modes ----------------------------------------------------------

test("automatic downloads on (the default): the update downloads at once, with no dot, to be installed on quit", async (t) => {
    const { updater, server, sent, autoUpdater } = await updaterFor({ version: "2.0.0", channels: { latest: "2.1.0" } }, t);
    const checked = await updater.check();
    assert.equal(checked.state, "downloading", "the check is done once the download has started");
    const done = await reaches(sent, "downloaded");
    assert.equal(done.version, "2.1.0");
    assert.equal(done.auto, true, "the page shows the toast");
    assert.equal(done.dot, false);
    assert.deepEqual(server.installers(), ["Kit-Test-Setup-2.1.0.exe"]);
    assert.equal(autoUpdater.autoInstallOnAppQuit, true);
    assert.deepEqual(sent.map((s) => s.state).filter((s, i, all) => s !== all[i - 1]), ["checking", "downloading", "downloaded"]);
    // Downloaded, nothing more is checked.
    assert.equal((await updater.check()).state, "downloaded");
    assert.deepEqual(server.channelFiles(), ["latest.yml"]);
});

test("automatic downloads off: the dot shows and nothing downloads, until Download Update", async (t) => {
    const { updater, server, sent } = await updaterFor({ version: "2.0.0", channels: { latest: "2.1.0" }, stored: { autoDownloadUpdates: false } }, t);
    const found = await updater.check();
    assert.deepEqual([found.state, found.version, found.dot], ["available", "2.1.0", true]);
    assert.deepEqual(server.installers(), []);

    const done = await updater.download();
    assert.deepEqual([done.state, done.auto, done.dot], ["downloaded", false, true], "the dot stays until the new version runs");
    assert.deepEqual(server.installers(), ["Kit-Test-Setup-2.1.0.exe"]);
    assert.ok(sent.some((s) => s.state === "downloading"));
});

test("turning automatic downloads on downloads an update that's waiting", async (t) => {
    const { updater, settings, sent } = await updaterFor({ version: "2.0.0", channels: { latest: "2.1.0" }, stored: { autoDownloadUpdates: false } }, t);
    await updater.check();
    const before = settings.get();
    settings.set({ autoDownloadUpdates: true });
    updater.settingsChanged({ autoDownloadUpdates: true }, before);
    assert.equal((await reaches(sent, "downloaded")).auto, true);
});

test("a failed download says so, and the dot shows, as if the toggle were off", async (t) => {
    const { updater, sent } = await updaterFor({ version: "2.0.0", channels: { latest: { version: "2.1.0", sha512: "wrong" } } }, t);
    await updater.check();
    const failed = await reaches(sent, "error");
    assert.deepEqual([failed.error, failed.dot, failed.auto, failed.version], ["download", true, false, "2.1.0"]);
});

test("a check that fails says so, and a download isn't offered", async (t) => {
    const { updater } = await updaterFor({ version: "2.0.0", channels: {} }, t);
    const status = await updater.check();
    assert.deepEqual([status.state, status.error], ["error", "check"]);
    assert.equal((await updater.download()).state, "error", "there's nothing to download");
});

test("a failed check says why: a release with no update files, a server that's down, or no network", async (t) => {
    // The server is up, but has no latest.yml: a release published without its update files.
    const noFiles = await updaterFor({ version: "2.0.0", channels: {} }, t);
    assert.equal((await noFiles.updater.check()).reason, "no-files");

    // The server refuses: something answered, so the computer isn't offline.
    const down = await updaterFor({ version: "2.0.0", channels: {} }, t);
    await down.server.close();
    assert.equal((await down.updater.check()).reason, "other");

    // Electron says there's no network.
    const offline = await updaterFor({ version: "2.0.0", channels: {}, online: false }, t);
    assert.equal((await offline.updater.check()).reason, "offline");

    // The next check starts afresh.
    const checking = noFiles.updater.check();
    assert.equal(noFiles.updater.status().reason, null);
    await checking;
});

test("checkFailureOf() reads Chromium's and Node's errors, and a refused connection isn't offline", () => {
    const failure = (message, code) => checkFailureOf(Object.assign(new Error(message), code ? { code } : {}));
    assert.equal(failure("net::ERR_INTERNET_DISCONNECTED"), "offline");
    assert.equal(failure("net::ERR_NAME_NOT_RESOLVED"), "offline");
    assert.equal(failure("getaddrinfo ENOTFOUND github.com", "ENOTFOUND"), "offline");
    assert.equal(failure("net::ERR_CONNECTION_REFUSED"), "other");
    assert.equal(failure("connect ECONNREFUSED 127.0.0.1:1", "ECONNREFUSED"), "other");
    assert.equal(failure("HttpError: 403 rate limit exceeded"), "other");
    assert.equal(failure("Cannot find latest.yml", "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND"), "no-files");
    assert.equal(checkFailureOf(new Error("anything"), false), "offline", "Electron's own word wins");
    assert.equal(checkFailureOf(undefined), "other");
});

test("a failed check, and a failed download, are logged as one line each: the channel, the reason and the error's first line", async (t) => {
    const check = await updaterFor({ version: "2.0.0", channels: {} }, t);
    await check.updater.check();
    assert.equal(check.logged.length, 1);
    assert.match(check.logged[0], /^Update check failed \(stable channel, no-files\): ERR_UPDATER_CHANNEL_FILE_NOT_FOUND: /);
    assert.doesNotMatch(check.logged[0], /\n/, "no stack");

    const download = await updaterFor({ version: "2.0.0", channels: { latest: { version: "2.1.0", sha512: "wrong" } } }, t);
    await download.updater.check();
    await reaches(download.sent, "error");
    // electron-updater (6.8.11 on) warns of the mismatch itself, through the kit's log: one line too.
    const own = download.logged.filter((line) => !line.startsWith("electron-updater: "));
    assert.equal(own.length, 1);
    assert.match(own[0], /^Update download failed \(version 2\.1\.0\): /);
    for (const line of download.logged) assert.doesNotMatch(line, /\n/);
    assert.ok(download.logged.length <= 2, download.logged.join("\n"));
});

/** Run fn with the console's methods recording what reaches them, and return what did. */
async function consoleDuring(fn) {
    const printed = [];
    const kept = {};
    for (const name of ["log", "info", "warn", "error", "debug"]) {
        kept[name] = console[name];
        console[name] = (...args) => printed.push(`${name}: ${args.join(" ")}`);
    }
    try {
        await fn();
    } finally {
        Object.assign(console, kept);
    }
    return printed;
}

/** electron-updater's error dump for a failed request, as it logs it: the URL with a token, the response's headers and a stack. */
const DUMP = [
    "Error: Error: Cannot find channel \"latest.yml\" update info: HttpError: 404 ",
    "\"method: GET url: https://example.com/releases/download/v2.1.0/latest.yml?token=SECRET123&x=1\n\nPlease double check\"",
    "Headers: {\"server\":\"nginx\",\"set-cookie\":\"session=abc\"}",
    "    at createHttpError (C:\\Users\\will\\AppData\\Local\\Programs\\app\\resources\\app.asar\\node_modules\\builder-util-runtime\\out\\httpExecutor.js:20:12)",
].join("\n");

test("electron-updater's logger is the kit's log: its info and error dumps at debug only, its warnings at warn, redacted, never on the console", async () => {
    const autoUpdater = fakeAutoUpdater();
    const lines = [];
    const out = { log: (m) => lines.push(`log: ${m}`), warn: (m) => lines.push(`warn: ${m}`), error: (m) => lines.push(`error: ${m}`) };
    const printed = await consoleDuring(() => {
        for (const level of ["INFO", "DEBUG"]) {
            lines.length = 0;
            const log = createLog({ level, console: out, now: () => new Date(0) });
            const updater = createUpdater({ options: { checkOnLaunch: false }, app: { isPackaged: true, getVersion: () => "2.0.0" }, settings: memorySettings().settings, send: () => {}, load: () => autoUpdater, log });
            updater.start();
            autoUpdater.logger.info("Checking for update");
            autoUpdater.logger.error(DUMP);
            autoUpdater.logger.warn("Cannot parse blockmap");
            const written = log.lines().slice(1).join("\n");
            if (level === "INFO") {
                // At the default level, only the warning is kept.
                assert.deepEqual(log.lines().slice(1), ["[1970-01-01T00:00:00.000Z] [WARN] electron-updater: Cannot parse blockmap"]);
                assert.deepEqual(lines, ["warn: electron-updater: Cannot parse blockmap"]);
            } else {
                assert.match(written, /\[DEBUG\] electron-updater: Checking for update/);
                assert.match(written, /\[DEBUG\] electron-updater: Error: Error: Cannot find channel/);
                assert.doesNotMatch(written, /\[(ERROR|INFO)\]/, "nothing above debug but the warning");
                // Redacted: the URL without its query, the path cut to its file name.
                assert.ok(written.includes("https://example.com/releases/download/v2.1.0/latest.yml"));
                assert.doesNotMatch(written, /SECRET123|Users|will/);
                assert.match(written, /…\\httpExecutor\.js:20:12/);
            }
        }
    });
    assert.deepEqual(printed, [], "electron-updater writes nothing to the console itself");
});

test("with no log, electron-updater says nothing at all", async () => {
    assert.equal(updaterLogger(null), null);
    const autoUpdater = fakeAutoUpdater();
    createUpdater({ options: { checkOnLaunch: false }, app: { isPackaged: true, getVersion: () => "2.0.0" }, settings: memorySettings().settings, send: () => {}, load: () => autoUpdater }).start();
    assert.equal(autoUpdater.logger, null, "null: electron-updater's own no-op logger");
});

test("the real electron-updater, checking a server that fails, prints nothing, and its dump is in the log at debug only", async (t) => {
    const server = await startUpdateServer({});
    t.after(() => server.close());
    const { autoUpdater, dir } = realAutoUpdater({ version: "2.0.0", url: server.url });
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const log = createLog({ level: "DEBUG", console: { log() {}, warn() {}, error() {} } });
    const updater = createUpdater({ options: { checkOnLaunch: false }, app: { isPackaged: true, getVersion: () => "2.0.0" }, settings: memorySettings().settings, send: () => {}, load: () => autoUpdater, log, isOnline: () => true });
    const printed = await consoleDuring(async () => {
        updater.start();
        assert.equal((await updater.check()).state, "error");
    });
    assert.deepEqual(printed, []);
    const lines = log.lines().slice(1);
    assert.ok(lines.some((line) => /\[DEBUG\] electron-updater: .*Cannot find channel "latest(-linux)?\.yml"/.test(line)), lines.join("\n"));
    // Above debug: the kit's own one line, and nothing of electron-updater's.
    const loud = lines.filter((line) => !line.includes("[DEBUG]"));
    assert.equal(loud.length, 1, loud.join("\n"));
    assert.match(loud[0], /\[WARN\] Update check failed \(stable channel, no-files\)/);
});

/** Stand in for quitAndInstall on the real autoUpdater, so the made-up installer never runs: records each call. */
function keepFromRunning(autoUpdater, { starts = true } = {}) {
    const calls = [];
    autoUpdater.quitAndInstall = (...args) => {
        calls.push(args);
        autoUpdater.quitAndInstallCalled = starts;
    };
    return calls;
}

test("Restart Now installs the update downloaded: silently, then the new version runs", async (t) => {
    const { updater, sent, autoUpdater, logged } = await updaterFor({ version: "2.0.0", channels: { latest: "2.1.0" } }, t);
    const calls = keepFromRunning(autoUpdater);
    await updater.check();
    await reaches(sent, "downloaded");
    assert.equal((await updater.install()).state, "downloaded");
    assert.deepEqual(calls, [[true, true]]);
    assert.deepEqual(logged, []);
});

test("Restart Now does nothing until an update has downloaded", async (t) => {
    const { updater, autoUpdater } = await updaterFor({ version: "2.0.0", channels: { latest: "2.1.0" }, stored: { autoDownloadUpdates: false } }, t);
    const calls = keepFromRunning(autoUpdater);
    assert.equal((await updater.install()).state, "idle");
    assert.equal((await updater.check()).state, "available");
    assert.equal((await updater.install()).state, "available");
    assert.deepEqual(calls, []);
});

test("an installer that can't be started is one warning in the log, and the update still waits", async (t) => {
    const { updater, sent, autoUpdater, logged } = await updaterFor({ version: "2.0.0", channels: { latest: "2.1.0" } }, t);
    keepFromRunning(autoUpdater, { starts: false });
    await updater.check();
    await reaches(sent, "downloaded");
    assert.equal((await updater.install()).state, "downloaded");
    assert.deepEqual(logged, ["Update install failed (version 2.1.0): the installer couldn't be started."]);
});

test("Download Update does nothing with no update found", async (t) => {
    const { updater, server } = await updaterFor({ version: "2.0.0", channels: { latest: "2.0.0" }, stored: { autoDownloadUpdates: false } }, t);
    assert.equal((await updater.download()).state, "idle");
    await updater.check();
    assert.equal((await updater.download()).state, "none");
    assert.deepEqual(server.installers(), []);
});

test("moving to a channel that wouldn't offer the update downloaded keeps it from installing on quit", async (t) => {
    const { updater, settings, sent, autoUpdater } = await updaterFor({ version: "2.0.0", channels: { beta: "2.1.0-beta.1", latest: "2.0.0" }, stored: { updateChannel: "beta" } }, t);
    await updater.check();
    await reaches(sent, "downloaded");
    const before = settings.get();
    settings.set({ updateChannel: "stable" });
    updater.settingsChanged({ updateChannel: "stable" }, before);
    assert.equal(autoUpdater.autoInstallOnAppQuit, false);
    await reaches(sent, "none");
});

test("two checks at once are one check", async (t) => {
    const { updater, server } = await updaterFor({ version: "2.0.0", channels: { latest: "2.0.0" } }, t);
    const [a, b] = await Promise.all([updater.check(), updater.check()]);
    assert.deepEqual([a.state, b.state], ["none", "none"]);
    assert.deepEqual(server.channelFiles(), ["latest.yml"]);
});

// -- Privacy ----------------------------------------------------------------

test("no ID of the install is made: none is written to userData, and every request sends the fixed one", async (t) => {
    const { updater, server, sent, dir } = await updaterFor({ version: "2.0.0", channels: { latest: "2.1.0" } }, t);
    await updater.check();
    await reaches(sent, "downloaded");
    assert.ok(server.requests.length >= 2);
    for (const request of server.requests) assert.equal(request.headers["x-user-staging-id"], STAGING_ID, request.file);
    assert.equal(fs.existsSync(path.join(dir, ".updaterId")), false, "electron-updater wrote .updaterId");
});

test("left to itself, the same electron-updater writes .updaterId: the test above would see it", async (t) => {
    const server = await startUpdateServer({ latest: "2.0.0" });
    t.after(() => server.close());
    const { autoUpdater, dir } = realAutoUpdater({ version: "2.0.0", url: server.url });
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    await autoUpdater.checkForUpdates();
    assert.match(fs.readFileSync(path.join(dir, ".updaterId"), "utf8"), /^[0-9a-f-]{36}$/);
});

test("a staged release is offered to every install, without an ID to place it", async (t) => {
    const { updater, dir } = await updaterFor({ version: "2.0.0", channels: { latest: { version: "2.1.0", stagingPercentage: 0 } }, stored: { autoDownloadUpdates: false } }, t);
    const status = await updater.check();
    assert.equal(status.state, "available");
    assert.equal(status.version, "2.1.0");
    assert.equal(fs.existsSync(path.join(dir, ".updaterId")), false);
});

test("a .updaterId an earlier version wrote is deleted as the updater starts, and never read or sent", async (t) => {
    const old = "6f1c2a3b-4d5e-5f60-8a7b-9c0d1e2f3a4b";
    const { updater, server, dir, logged } = await updaterFor({
        version: "2.0.0",
        channels: { latest: "2.0.0" },
        before: (userData) => fs.writeFileSync(path.join(userData, ".updaterId"), old),
    }, t);
    assert.equal(fs.existsSync(path.join(dir, ".updaterId")), false, "the old ID is still there");
    assert.ok(logged.some((line) => line.includes(".updaterId")), "the log says it was deleted");
    await updater.check();
    assert.equal(fs.existsSync(path.join(dir, ".updaterId")), false, "a check wrote one again");
    assert.ok(server.requests.length >= 1);
    assert.ok(!server.requests.some((r) => Object.values(r.headers).includes(old)));
});

test("run from source, the updater leaves userData alone", async (t) => {
    const { dir } = await updaterFor({
        version: "2.0.0",
        channels: { latest: "2.0.0" },
        isPackaged: false,
        before: (userData) => fs.writeFileSync(path.join(userData, ".updaterId"), "x"),
    }, t);
    assert.equal(fs.readFileSync(path.join(dir, ".updaterId"), "utf8"), "x");
});

test("withoutInstallId() throws if electron-updater no longer holds the ID in a Lazy, so an upgrade can't quietly write it again", () => {
    assert.throws(() => withoutInstallId({}), /stagingUserIdPromise/);
    assert.throws(() => withoutInstallId({ stagingUserIdPromise: Promise.resolve("x") }), /stagingUserIdPromise/);
});

test("nothing is checked until the app asks: the launch check is scheduled 5 seconds in, and only with checkOnLaunch", async (t) => {
    const on = await updaterFor({ version: "2.0.0", channels: { latest: "2.0.0" } }, t);
    assert.deepEqual(on.server.requests, []);
    assert.deepEqual(on.scheduled.map((s) => s.ms), [LAUNCH_CHECK_DELAY]);
    assert.equal(LAUNCH_CHECK_DELAY, 5000);
    on.scheduled[0].run();
    await reaches(on.sent, "none");
    assert.deepEqual(on.server.channelFiles(), ["latest.yml"]);

    const off = await updaterFor({ version: "2.0.0", channels: { latest: "2.0.0" }, options: { checkOnLaunch: false } }, t);
    assert.deepEqual(off.scheduled, []);
    assert.deepEqual(off.server.requests, []);
    assert.equal(off.updater.status().pending, false);
});

test("the launch check is pending until a check runs, and a check run sooner takes its place: the launch never checks twice", async (t) => {
    const { updater, server, scheduled, sent } = await updaterFor({ version: "2.0.0", channels: { latest: "2.0.0" } }, t);
    assert.deepEqual([updater.status().state, updater.status().pending], ["idle", true]);
    const checked = updater.check();
    assert.equal(sent.at(-1).state, "checking");
    assert.equal(sent.at(-1).pending, false, "the page is told at once");
    await checked;
    const requests = server.requests.length;
    assert.ok(requests > 0);
    scheduled[0].run();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(server.requests.length, requests, "the timer checks nothing");
    assert.equal(updater.status().state, "none");
});

test("an app run from its source never loads electron-updater, and never checks", async (t) => {
    const { updater, server, loads, scheduled, data } = await updaterFor({ version: "2.0.0-beta.1", channels: { latest: "2.1.0" }, isPackaged: false }, t);
    assert.equal(loads(), 0);
    assert.deepEqual(scheduled, []);
    const status = await updater.check();
    assert.deepEqual([status.state, status.reason], ["unavailable", "not-packaged"]);
    assert.equal((await updater.download()).state, "unavailable");
    assert.deepEqual(server.requests, []);
    assert.equal(data.settings.updateChannel, "beta", "the channel is still saved, so the Update tab shows it");
});

test("without the updates option there's no updater: nothing is loaded, saved or checked", async (t) => {
    const { updater, server, loads, data } = await updaterFor({ version: "2.0.0", channels: { latest: "2.1.0" }, options: null }, t);
    assert.equal(loads(), 0);
    assert.deepEqual([updater.status().state, updater.status().reason], ["unavailable", "off"]);
    assert.equal((await updater.check()).state, "unavailable");
    assert.deepEqual(server.requests, []);
    assert.equal(data.settings.updateChannel, undefined);
});

// -- Through a proxy --------------------------------------------------------

const PROXY = { proxyRules: "socks5://127.0.0.1:1080", proxyBypassRules: "<-loopback>" };

/** The configs setProxy() was given on a stand-in session, each followed by closeAllConnections(). */
const appliedOn = (netSession) => netSession.calls.map((c) => (c.call === "setProxy" ? c.config : c.call));

test("setProxy() refuses anything but { proxyRules, proxyBypassRules? } as strings, or null, and applies nothing", async (t) => {
    assert.deepEqual(checkProxy(null), { mode: "system" });
    assert.deepEqual(checkProxy({ proxyRules: "http=127.0.0.1:8080" }), { mode: "fixed_servers", proxyRules: "http=127.0.0.1:8080" });
    assert.deepEqual(checkProxy(PROXY), { mode: "fixed_servers", ...PROXY });
    const refused = [
        [undefined, /takes \{ proxyRules, proxyBypassRules \}, or null/],
        ["socks5://127.0.0.1:1080", /takes \{ proxyRules/],
        [[PROXY], /takes \{ proxyRules/],
        [{}, /proxyRules must be a string/],
        [{ proxyRules: "" }, /proxyRules must be a string/],
        [{ proxyRules: 1080 }, /proxyRules must be a string/],
        [{ proxyRules: "socks5://127.0.0.1:1080", proxyBypassRules: ["<-loopback>"] }, /proxyBypassRules must be a string/],
        [{ proxyRules: "socks5://127.0.0.1:1080", mode: "direct" }, /mode isn't an option/],
        [{ proxyRules: "socks5://127.0.0.1:1080", pacScript: "http://wpad/wpad.dat" }, /pacScript isn't an option/],
    ];
    for (const [bad, error] of refused) assert.throws(() => checkProxy(bad), (err) => error.test(err.message) && err.message.startsWith("kit.updater.setProxy(): "), String(bad));

    const { updater, netSession } = await updaterFor({ version: "2.0.0", channels: {}, options: { checkOnLaunch: false } }, t);
    for (const [bad, error] of refused) assert.throws(() => updater.setProxy(bad), error);
    await updater.check();
    assert.deepEqual(netSession.calls, [], "the session is never touched");
});

test("a proxy set before electron-updater loads is kept, and applied as it loads, before the first check, then the connections closed", async (t) => {
    const { updater, server, netSession, proxied } = await updaterFor({ version: "2.0.0", channels: { latest: "2.0.0" }, proxy: PROXY }, t);
    // Kept, with nothing loaded yet to apply it to: it resolved at once.
    await proxied;
    assert.equal((await updater.check()).state, "none");
    assert.deepEqual(netSession.calls, [
        { call: "setProxy", config: { mode: "fixed_servers", ...PROXY }, seen: 0 },
        { call: "closeAllConnections", seen: 0 },
    ]);
    assert.deepEqual(server.channelFiles(), ["latest.yml"]);
});

test("only the last proxy set before electron-updater loads is applied", async (t) => {
    const server = await startUpdateServer({ latest: "2.0.0" });
    t.after(() => server.close());
    const { autoUpdater, dir } = realAutoUpdater({ version: "2.0.0", url: server.url });
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const netSession = fakeNetSession();
    Object.defineProperty(autoUpdater, "netSession", { get: () => netSession });
    const updater = createUpdater({ options: { checkOnLaunch: false }, app: { isPackaged: true, getVersion: () => "2.0.0" }, settings: memorySettings().settings, send: () => {}, load: () => autoUpdater });
    await updater.setProxy(PROXY);
    await updater.setProxy(null);
    assert.deepEqual(netSession.calls, []);
    updater.start();
    await updater.check();
    assert.deepEqual(appliedOn(netSession), [{ mode: "system" }, "closeAllConnections"]);
});

test("null puts the system's proxy settings back, and setProxy() resolves once they're applied and the connections closed", async (t) => {
    const { updater, netSession } = await updaterFor({ version: "2.0.0", channels: {}, proxy: PROXY }, t);
    const release = netSession.hold();
    let done = false;
    const applied = updater.setProxy(null).then(() => (done = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(done, false, "resolved before the session had it");
    release();
    await applied;
    assert.deepEqual(appliedOn(netSession), [{ mode: "fixed_servers", ...PROXY }, "closeAllConnections", { mode: "system" }, "closeAllConnections"]);
});

test("null goes back to no proxy at all when the app was launched with --no-proxy-server, as its tests launch it, so nothing searches the network for one", async () => {
    for (const [switches, expected] of [[["no-proxy-server"], { mode: "direct" }], [[], { mode: "system" }], [["proxy-server"], { mode: "system" }]]) {
        const netSession = fakeNetSession();
        const autoUpdater = fakeAutoUpdater({ netSession });
        const app = { isPackaged: true, getVersion: () => "2.0.0", commandLine: { hasSwitch: (name) => switches.includes(name) } };
        const updater = createUpdater({ options: { checkOnLaunch: false }, app, settings: memorySettings().settings, send: () => {}, load: () => autoUpdater });
        updater.start();
        await updater.setProxy(PROXY);
        await updater.setProxy(null);
        assert.deepEqual(appliedOn(netSession).filter((c) => c !== "closeAllConnections"), [{ mode: "fixed_servers", ...PROXY }, expected], switches.join() || "no switch");
    }
});

test("calls apply in order, each one's connections closed before the next is set", async (t) => {
    const { updater, netSession } = await updaterFor({ version: "2.0.0", channels: {} }, t);
    const release = netSession.hold();
    const first = { proxyRules: "http=127.0.0.1:8001" };
    const last = { proxyRules: "http=127.0.0.1:8003" };
    const all = Promise.all([updater.setProxy(first), updater.setProxy(null), updater.setProxy(last)]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(netSession.calls.length, 1, "the next waits for the one being applied");
    release();
    await all;
    assert.deepEqual(appliedOn(netSession), [
        { mode: "fixed_servers", ...first }, "closeAllConnections",
        { mode: "system" }, "closeAllConnections",
        { mode: "fixed_servers", ...last }, "closeAllConnections",
    ]);
});

test("a check waits for a proxy being applied: nothing reaches the server until it's in place", async (t) => {
    const { updater, server, netSession } = await updaterFor({ version: "2.0.0", channels: { latest: "2.0.0" } }, t);
    const release = netSession.hold();
    const applied = updater.setProxy(PROXY);
    const checked = updater.check();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(updater.status().state, "checking", "the page is told it's checking");
    assert.deepEqual(server.requests, []);
    release();
    await applied;
    assert.equal((await checked).state, "none");
    assert.deepEqual(netSession.calls.map((c) => [c.call, c.seen]), [["setProxy", 0], ["closeAllConnections", 0]]);
    assert.deepEqual(server.channelFiles(), ["latest.yml"]);
});

test("Download Update waits for a proxy being applied too", async (t) => {
    const { updater, server, netSession } = await updaterFor({ version: "2.0.0", channels: { latest: "2.1.0" }, stored: { autoDownloadUpdates: false } }, t);
    assert.equal((await updater.check()).state, "available");
    const release = netSession.hold();
    updater.setProxy(PROXY);
    const downloaded = updater.download();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(server.installers(), []);
    release();
    assert.equal((await downloaded).state, "downloaded");
    assert.deepEqual(server.installers(), ["Kit-Test-Setup-2.1.0.exe"]);
});

test("a change of proxy mid-download cancels it: it fails and says so, nothing starts again, and Download Update tries again", async (t) => {
    const { updater, server, sent, logged, netSession } = await updaterFor({ version: "2.0.0", channels: { latest: "2.1.0" }, stored: { autoDownloadUpdates: false } }, t);
    await updater.check();
    server.hold(true);
    const downloading = updater.download();
    for (let i = 0; i < 200 && server.installers().length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(updater.status().state, "downloading");
    await updater.setProxy(PROXY);
    const failed = await downloading;
    assert.deepEqual([failed.state, failed.error, failed.dot, failed.version], ["error", "download", true, "2.1.0"]);
    assert.deepEqual(appliedOn(netSession), [{ mode: "fixed_servers", ...PROXY }, "closeAllConnections"]);
    assert.deepEqual(logged, ["Update download failed (version 2.1.0): the proxy changed under it"]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(server.installers(), ["Kit-Test-Setup-2.1.0.exe"], "nothing starts again by itself");
    assert.equal(sent.at(-1).state, "error");

    server.hold(false);
    assert.equal((await updater.download()).state, "downloaded");
    assert.equal(server.installers().length, 2);
    // Settled, a later change cancels nothing.
    await updater.setProxy(null);
    assert.equal(updater.status().state, "downloaded");
});

test("a proxy the session refuses rejects setProxy(), is one warning in the log, and the next check still runs", async (t) => {
    const { updater, netSession, logged } = await updaterFor({ version: "2.0.0", channels: { latest: "2.0.0" } }, t);
    netSession.setProxy = async () => {
        throw new Error("Invalid proxy rules");
    };
    await assert.rejects(updater.setProxy(PROXY), /Invalid proxy rules/);
    assert.equal((await updater.check()).state, "none");
    assert.deepEqual(logged, ["Couldn't set the proxy for update checks: Invalid proxy rules"]);
});

test("with no updater loaded, setProxy() resolves at once and touches no session: run from source, or with no updates option", async (t) => {
    for (const how of [{ isPackaged: false }, { options: null }]) {
        const { updater, netSession, loads } = await updaterFor({ version: "2.0.0", channels: {}, ...how }, t);
        assert.equal(await updater.setProxy(PROXY), undefined);
        assert.equal(await updater.setProxy(null), undefined);
        assert.equal(loads(), 0, "electron-updater isn't loaded for it");
        assert.deepEqual(netSession.calls, []);
    }
});

test("with no proxy ever set, electron-updater's session is left as it is", async (t) => {
    const { updater, netSession } = await updaterFor({ version: "2.0.0", channels: { latest: "2.1.0" } }, t);
    await updater.check();
    assert.deepEqual(netSession.calls, []);
});

// -- kit.start() ------------------------------------------------------------

test("the updates option is checked when kit.start() is called", () => {
    assert.equal(checkUpdates(undefined), null);
    assert.equal(checkUpdates(false), null);
    assert.deepEqual(checkUpdates(true), { checkOnLaunch: true });
    assert.deepEqual(checkUpdates({}), { checkOnLaunch: true });
    assert.deepEqual(checkUpdates({ checkOnLaunch: false }), { checkOnLaunch: false });
    for (const [bad, error] of [["yes", /updates must be an object/], [[], /updates must be an object/], [{ feed: "x" }, /updates\.feed isn't an option/], [{ checkOnLaunch: "no" }, /checkOnLaunch must be true or false/]]) {
        assert.throws(() => checkUpdates(bad), error);
    }
    const { main, handlers } = loadMain();
    assert.throws(() => main.start({ updates: { checkOnLaunch: 1 } }), /checkOnLaunch/);
    assert.equal(handlers.size, 0, "nothing is registered");
});

test("kit.start() answers update:get-status, update:check, update:download and update:install, for the app's own page only", async () => {
    const { main, handlers, eventFrom } = loadMain({ version: "2.0.0" });
    await main.start({ updates: {} }).ready;
    const page = eventFrom(appPage());
    // Run by plain Node, the stand-in app isn't packaged.
    assert.deepEqual(await handlers.get(INVOKE.UPDATE_GET_STATUS)(page), {
        state: "unavailable", reason: "not-packaged", version: null, tag: null, percent: null, dot: false, auto: false, error: null, pending: false, current: "2.0.0", channel: "stable",
    });
    assert.equal((await handlers.get(INVOKE.UPDATE_CHECK)(page)).state, "unavailable");
    assert.equal((await handlers.get(INVOKE.UPDATE_DOWNLOAD)(page)).state, "unavailable");
    assert.equal((await handlers.get(INVOKE.UPDATE_INSTALL)(page)).state, "unavailable");
    for (const channel of [INVOKE.UPDATE_GET_STATUS, INVOKE.UPDATE_CHECK, INVOKE.UPDATE_DOWNLOAD, INVOKE.UPDATE_INSTALL]) {
        assert.throws(() => handlers.get(channel)(eventFrom("https://example.com/")), /for the app's own page only/, channel);
    }
});

test("kit.start() without updates has an Update tab with no updater, and saves no channel", async () => {
    const { main, handlers, eventFrom, stored } = loadMain({ version: "2.0.0-beta.1" });
    await main.start().ready;
    const status = await handlers.get(INVOKE.UPDATE_GET_STATUS)(eventFrom(appPage()));
    assert.deepEqual([status.state, status.reason, status.channel], ["unavailable", "off", "beta"]);
    assert.equal(stored.settings, undefined, "nothing is written");
});

test("update:status goes to the app's own windows, in the UI session, and no other", async () => {
    // A stand-in electron-updater, which finds nothing.
    const autoUpdater = fakeAutoUpdater({
        checkForUpdates: async () => ({ isUpdateAvailable: false, updateInfo: { version: "2.0.0" } }),
    });
    const { main, handlers, eventFrom, openWindow, fakeSession, electron } = loadMain({ version: "2.0.0", isPackaged: true, autoUpdater });
    await main.start({ updates: { checkOnLaunch: false } }).ready;
    const ui = openWindow();
    ui.webContents.session = electron.session.defaultSession;
    const other = openWindow();
    other.webContents.session = fakeSession();

    assert.equal((await handlers.get(INVOKE.UPDATE_CHECK)(eventFrom(appPage()))).state, "none");
    assert.deepEqual(ui.sent.map((m) => [m.channel, m.args[0].state]), [[PUSH.UPDATE_STATUS, "checking"], [PUSH.UPDATE_STATUS, "none"]]);
    assert.deepEqual(other.sent, []);
    assert.equal(autoUpdater.requestHeaders["x-user-staging-id"], STAGING_ID);
    assert.equal(autoUpdater.autoInstallOnAppQuit, true);
});

test("a change of channel from the app's main, not only the page, checks again", async () => {
    let checks = 0;
    const autoUpdater = fakeAutoUpdater({
        checkForUpdates: async () => (checks++, { isUpdateAvailable: false, updateInfo: { version: "2.0.0" } }),
    });
    const { main } = loadMain({ version: "2.0.0", isPackaged: true, autoUpdater });
    const kit = main.start({ updates: { checkOnLaunch: false } });
    await kit.ready;
    kit.settings.set({ updateChannel: "beta" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(checks, 1);
    assert.equal(autoUpdater.channel, "beta");
});

test("kit.start() gives the app updater.setProxy(): checked, and resolved at once from source", async () => {
    const { main } = loadMain({ version: "2.0.0" });
    const kit = main.start({ updates: {} });
    await kit.ready;
    assert.equal(await kit.updater.setProxy(PROXY), undefined);
    assert.equal(await kit.updater.setProxy(null), undefined);
    assert.throws(() => kit.updater.setProxy({ proxyRules: 1 }), /^Error: kit\.updater\.setProxy\(\): proxyRules must be a string/);
});

test("kit.updater.setProxy() before the app is ready is applied to electron-updater's session as it loads", async () => {
    const netSession = fakeNetSession();
    const checked = [];
    const autoUpdater = fakeAutoUpdater({
        netSession,
        checkForUpdates: async () => (checked.push(netSession.calls.length), { isUpdateAvailable: false, updateInfo: { version: "2.0.0" } }),
    });
    const { main, handlers, eventFrom } = loadMain({ version: "2.0.0", isPackaged: true, autoUpdater });
    const kit = main.start({ updates: { checkOnLaunch: false } });
    await kit.updater.setProxy(PROXY);
    assert.deepEqual(netSession.calls, []);
    await kit.ready;
    assert.equal((await handlers.get(INVOKE.UPDATE_CHECK)(eventFrom(appPage()))).state, "none");
    assert.deepEqual(appliedOn(netSession), [{ mode: "fixed_servers", ...PROXY }, "closeAllConnections"]);
    assert.deepEqual(checked, [2], "the check came after both");
});
