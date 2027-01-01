"use strict";

// electron-kit's page library, loaded as a classic script from node_modules:
//
//     <script src="../node_modules/@diamonddigitaldev/electron-kit/page/kit.js"></script>
//
// It sets one global, window.kit, and has no import or export, so it works in a
// classic-script page and beside a module page alike (load it first). The
// shared components (kit.ui), the format helpers (kit.format) and the key
// guard (kit.keys) fill these namespaces piece by piece.
//
// kit.ui.mountShell() builds the app's frame around its own sections:
//
//     const shell = kit.ui.mountShell({
//         title:    "Diamond File Converter",
//         sections: [{ view: "convert", label: "Convert", icon: "swap_horiz", element: $("convert-view") }],
//         toolbar:  $("toolbar"),            // the header's controls, shared by every section, hidden on Settings
//         settingsTabs: [{ id: "general", label: "General", render: (pane) => { … } }],
//         credits:  { logo: "assets/logo.png" },
//         onViewChange: (view) => { … },
//         busy:     () => converting ? "A conversion is running." : null,   // asked before Restart Now
//     });
//     await shell.ready;                    // the settings and the Credits tab are loaded
//
// It builds the nav rail (the app's sections, then Settings above Collapse),
// the header, and the Settings view (the app's tabs, then Update, then Credits
// last), moves the app's elements into them, and routes between the views.
// The Update tab and the update dot follow the kit's updater (update:status).
// Restart Now installs a downloaded update at once; when busy() gives a
// reason, the kit asks first, with that reason, in its own prompt.
// With statusBar: { items: [{ id, label, live, panel: { label, width } }] },
// it adds a bar along the window's bottom, under the rail and the sections,
// hidden until shell.statusBar.show(true): each item a button the app fills
// (shell.statusBar.item(id).button), opening a panel above it that the app
// fills too (.panel). kit.ui.statusLine() is a card's status line on its own.
// With dock: element, that element sits under every view, in line with the
// content's edges and as tall as the app makes it (a player's controls), and
// the app hides it with its own hidden attribute. When the main window is made
// with fullScreen: true, shell.setFullScreen(true) asks for full screen: the
// rail, the header and the bottom bar are hidden, until Escape or
// shell.setFullScreen(false). A section with edgeToEdge: true (a picture) then
// fills the screen, and the dock floats over it; under any other it stays put.
// onFullScreenChange(on) hears each change.
//
// kit.ui.toast(message, { type, timeout, action }) shows a toast under the
// header; its action shows a list under the message (what was skipped).
// kit.ui.confirm({ title, body, … }) asks a question in a modal, one at a
// time, and resolves with the answer; its batch form takes the answers as
// choices, with Apply to All Remaining. kit.ui.dialog({ title, icon, body,
// actions }) is a small form in the same modal, the app's own fields in it,
// waiting its turn with the prompts, and resolves with the button pressed;
// wide, focus and note give it room for a picture, a first focus and a line
// beside its buttons. Toasts show over both.
// kit.ui.progress(), kit.ui.actionBar() and kit.ui.dropZone() are the parts of
// a section that works through a list of files: a bar (null is "not known"),
// the bar under the list with its status line and its one primary action, and
// files dropped from the desktop. kit.ui.card() is one piece of work in a list
// (its name, lines, status dot, bar and buttons), kit.ui.cardGrid() lays a
// list's cards out and selects them, kit.ui.bulkBar() acts on what's selected,
// kit.ui.busy() shows a button doing what it says, kit.ui.switchField() is a
// switch whose help line says what the state it's in does, and can be mixed,
// kit.ui.mixedField() has a select or a box say "(Mixed)" where the things it
// sets differ,
// kit.ui.settingsCard() is one thing's settings, opened and closed by its
// header bar, kit.ui.menuButton() is an icon button opening a menu of choices,
// beside a card's select say, and kit.ui.stepSlider() is a choice of a few
// whole numbers, its knob snapping to each. kit.keys.onKey() listens for a section's own shortcuts, never while
// someone types or a modal is open; kit.format is the house's wording for
// counts, sizes and times.
// The shared markup is built with createElement and textContent, never HTML
// strings, and every icon is aria-hidden: an item's name is its label, which a
// collapsed rail hides visually but keeps for screen readers.

(() => {
    if (window.kit) return;

    /** The kit's bridge, from its session preload. A window in another session has none. */
    const bridge = () => window.kitAPI;

    // -- Building --------------------------------------------------------------

    /**
     * An element, with its classes, attributes and text, and its children appended.
     * @param {string} tag
     * @param {{ className?: string, text?: string, attrs?: Record<string, string> }} [props]
     * @param {(Node | string | null | false)[]} [children]
     */
    function el(tag, { className, text, attrs = {} } = {}, children = []) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
        for (const child of children) if (child) node.append(child);
        return node;
    }

    /** A Material Icons Round glyph, hidden from screen readers: the control around it carries the name. */
    const icon = (name, className = "") => el("span", { className: `material-icons-round ${className}`.trim(), text: name, attrs: { "aria-hidden": "true" } });

    /** A link that opens in the person's browser, through the kit's shell:open-external. */
    function externalLink(text, href) {
        const link = el("a", { text, attrs: { href } });
        link.addEventListener("click", (event) => {
            event.preventDefault();
            openExternal(href);
        });
        // A middle click would open the link in a new window of the app.
        link.addEventListener("auxclick", (event) => event.preventDefault());
        return link;
    }

    /** Open a link in the person's browser. A refusal (a link that isn't http(s)) opens nothing. */
    function openExternal(href) {
        bridge()?.openExternal(href).catch(() => {});
    }

    // -- Checking the options --------------------------------------------------

    const VIEW_NAME = /^[a-z][a-z0-9-]*$/;
    const KIT_TABS = ["update", "credits"];

    function checkOptions({ title, sections = [], toolbar, dock, settingsTabs = [], onViewChange, onFullScreenChange, busy, statusBar }) {
        const fail = (message) => {
            throw new Error(`kit.ui.mountShell(): ${message}`);
        };
        if (typeof title !== "string" || title === "") fail("title must be the app's name.");
        if (!Array.isArray(sections)) fail("sections must be a list.");
        const views = new Set(["settings"]);
        for (const [i, section] of sections.entries()) {
            const { view, label, icon: glyph, element, edgeToEdge } = section ?? {};
            if (typeof view !== "string" || !VIEW_NAME.test(view)) fail(`sections[${i}].view must be a lowercase name.`);
            if (views.has(view)) fail(`sections[${i}].view "${view}" is taken.`);
            views.add(view);
            if (typeof label !== "string" || label === "") fail(`sections[${i}].label must be its name.`);
            if (typeof glyph !== "string" || glyph === "") fail(`sections[${i}].icon must be a Material Icons Round glyph.`);
            if (!(element instanceof Element)) fail(`sections[${i}].element must be the section's element.`);
            if (edgeToEdge !== undefined && typeof edgeToEdge !== "boolean") fail(`sections[${i}].edgeToEdge must be true or false.`);
        }
        if (toolbar !== undefined && !(toolbar instanceof Element)) fail("toolbar must be an element.");
        if (dock !== undefined && !(dock instanceof HTMLElement)) fail("dock must be an element.");
        if (!Array.isArray(settingsTabs)) fail("settingsTabs must be a list.");
        const tabs = new Set(KIT_TABS);
        for (const [i, tab] of settingsTabs.entries()) {
            const { id, label, render } = tab ?? {};
            if (typeof id !== "string" || !VIEW_NAME.test(id)) fail(`settingsTabs[${i}].id must be a lowercase name.`);
            if (tabs.has(id)) fail(`settingsTabs[${i}].id "${id}" is taken.`);
            tabs.add(id);
            if (typeof label !== "string" || label === "") fail(`settingsTabs[${i}].label must be its name.`);
            if (typeof render !== "function") fail(`settingsTabs[${i}].render must be a function.`);
        }
        if (onViewChange !== undefined && typeof onViewChange !== "function") fail("onViewChange must be a function.");
        if (onFullScreenChange !== undefined && typeof onFullScreenChange !== "function") fail("onFullScreenChange must be a function.");
        if (busy !== undefined && typeof busy !== "function") fail("busy must be a function.");
        if (statusBar !== undefined) checkStatusBar(statusBar, fail);
    }

    /** What a bar item, and its panel, take. */
    const STATUS_ITEM = ["id", "label", "live", "panel"];
    const STATUS_PANEL = ["label", "width"];

    function checkStatusBar(statusBar, fail) {
        const extra = (given, known, where) => {
            const key = Object.keys(given).find((name) => !known.includes(name));
            if (key !== undefined) fail(`${where} has no option "${key}".`);
        };
        if (statusBar === null || typeof statusBar !== "object" || Array.isArray(statusBar)) fail("statusBar must be { items }.");
        extra(statusBar, ["items"], "statusBar");
        const { items } = statusBar;
        if (!Array.isArray(items) || items.length === 0) fail("statusBar.items must be a list of one or more.");
        const ids = new Set();
        for (const [i, item] of items.entries()) {
            const where = `statusBar.items[${i}]`;
            if (item === null || typeof item !== "object") fail(`${where} must be { id, label, live, panel }.`);
            extra(item, STATUS_ITEM, where);
            const { id, label, live = false, panel } = item;
            if (typeof id !== "string" || !VIEW_NAME.test(id)) fail(`${where}.id must be a lowercase name.`);
            if (ids.has(id)) fail(`${where}.id "${id}" is taken.`);
            ids.add(id);
            if (typeof label !== "string" || label === "") fail(`${where}.label must be its name.`);
            if (typeof live !== "boolean") fail(`${where}.live must be true or false.`);
            if (panel === null || typeof panel !== "object") fail(`${where}.panel must be { label, width }.`);
            extra(panel, STATUS_PANEL, `${where}.panel`);
            if (typeof panel.label !== "string" || panel.label === "") fail(`${where}.panel.label must be its name.`);
            if (!Number.isInteger(panel.width) || panel.width <= 0) fail(`${where}.panel.width must be its width in pixels, a whole number.`);
        }
    }

    // -- The Settings view -----------------------------------------------------

    /**
     * The Settings view: a heading, the tabs (role="tablist", arrow keys, Home
     * and End), and a pane per tab, each keeping its state while hidden. The
     * tabs sit on a thin line, and a thicker accent bar under the selected
     * one slides to the next tab chosen, taking its text's width.
     * @param {{ id: string, label: string, render: (pane: HTMLElement) => void }[]} tabs
     * @param {(id: string) => void} [onSelect] - told each tab selected
     */
    function buildSettings(tabs, onSelect) {
        const view = el("section", { className: "settings-view", attrs: { "aria-labelledby": "settings-title" } });
        const tablist = el("div", { className: "settings-tabs", attrs: { role: "tablist", "aria-labelledby": "settings-title" } });
        const indicator = el("span", { className: "settings-tab-indicator", attrs: { "aria-hidden": "true" } });
        const panes = el("div", { className: "tab-content settings-panes" });
        view.append(el("h2", { className: "settings-title", text: "Settings", attrs: { id: "settings-title" } }), tablist, panes);

        const buttons = tabs.map(({ id, label }) => {
            // The label in a span of its own: the bar is its width, whatever else the tab holds (the update dot).
            const button = el("button", {
                className: "settings-tab",
                attrs: { type: "button", role: "tab", id: `settings-tab-${id}`, "aria-controls": `settings-pane-${id}`, "data-tab": id },
            }, [el("span", { className: "settings-tab-label", text: label })]);
            tablist.append(button);
            return button;
        });
        tablist.append(indicator);

        /**
         * Put the bar under the selected tab, at its text's width: the update
         * dot beside the text, when it shows, moves nothing. Animated when the
         * selection moves; at once when the tabs are first laid out, or change
         * size (the view shown, the fonts loaded).
         */
        function placeIndicator({ animate }) {
            const label = buttons.find((b) => b.getAttribute("aria-selected") === "true")?.querySelector(".settings-tab-label");
            if (!label || !label.offsetWidth) return;
            tablist.classList.toggle("settings-tabs-instant", !animate);
            // The tab list is the label's offset parent, so its offset is from the list's edge.
            indicator.style.setProperty("--indicator-x", `${label.offsetLeft}px`);
            indicator.style.setProperty("--indicator-width", `${label.offsetWidth}px`);
            if (!animate) {
                // Let the jump land, then allow the next move to animate.
                indicator.getBoundingClientRect();
                requestAnimationFrame(() => tablist.classList.remove("settings-tabs-instant"));
            }
        }
        new ResizeObserver(() => placeIndicator({ animate: false })).observe(tablist);
        const paneOf = new Map(tabs.map(({ id }) => {
            const pane = el("div", { className: "tab-pane", attrs: { role: "tabpanel", id: `settings-pane-${id}`, "aria-labelledby": `settings-tab-${id}`, tabindex: "0" } });
            panes.append(pane);
            return [id, pane];
        }));

        /** Show a tab and its pane. Only the selected tab is in the Tab order; the arrow keys move between them. */
        function select(id, { focus = false, quiet = false } = {}) {
            const index = tabs.findIndex((tab) => tab.id === id);
            if (index === -1) return;
            buttons.forEach((button, i) => {
                const selected = i === index;
                button.setAttribute("aria-selected", String(selected));
                button.tabIndex = selected ? 0 : -1;
                paneOf.get(tabs[i].id).classList.toggle("active", selected);
                paneOf.get(tabs[i].id).classList.toggle("show", selected);
            });
            placeIndicator({ animate: true });
            if (focus) buttons[index].focus();
            if (!quiet) onSelect?.(id);
        }

        tablist.addEventListener("click", (event) => {
            const button = event.target.closest("[role=tab]");
            if (button) select(button.dataset.tab);
        });
        tablist.addEventListener("keydown", (event) => {
            const at = buttons.indexOf(document.activeElement);
            if (at === -1) return;
            const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            select(tabs[(next + buttons.length) % buttons.length].id, { focus: true });
        });

        // Quiet: the view is still being built.
        select(tabs[0].id, { quiet: true });
        return { view, select, pane: (id) => paneOf.get(id), tab: (id) => buttons[tabs.findIndex((tab) => tab.id === id)], selected: () => tabs[buttons.findIndex((b) => b.getAttribute("aria-selected") === "true")].id };
    }

    // -- The Update tab ----------------------------------------------------------

    /** The update channels, as the Update tab offers them, with the help line for each. */
    const UPDATE_CHANNELS = [
        { value: "stable", label: "Stable", help: "Finished releases only." },
        { value: "beta", label: "Beta", help: "Beta and stable releases. Test new features early, issues are expected." },
        { value: "alpha", label: "Alpha", help: "Alpha, beta, and stable releases. Unfinished features and many bugs, not recommended for most users." },
    ];

    /** What a failed check says, for each of the updater's reasons (checkFailureOf() in main/updater.js). */
    const CHECK_FAILURES = {
        offline: "Couldn't check for updates. You seem to be offline.",
        "no-files": "Couldn't check for updates. The newest release has no update files yet.",
        other: "Couldn't check for updates. Try again later.",
    };

    /**
     * The page of the release an update comes from, on GitHub (where every
     * app on the kit is published): the app's repository, and the release's
     * tag (or its version, if the server gave no tag). Elsewhere, null.
     * @param {string | null} repository - app:get-info's, an https URL
     * @param {{ version: string | null, tag?: string | null }} status
     */
    function releasePage(repository, { version, tag }) {
        if (!repository || !version) return null;
        try {
            const url = new URL(repository);
            if (url.hostname !== "github.com") return null;
            return `${url.origin}${url.pathname.replace(/\/+$/, "")}/releases/tag/${encodeURIComponent(tag ?? version)}`;
        } catch {
            return null;
        }
    }

    /** Keep a hyphenated word in the app's name on one line, in an element whose text has just been set. */
    function keepNameWhole(element, appName) {
        for (const word of new Set(appName.match(/\S+-\S+/g))) {
            for (const node of [...element.childNodes]) {
                const at = node.nodeType === Node.TEXT_NODE ? node.data.indexOf(word) : -1;
                if (at === -1) continue;
                node.replaceWith(node.data.slice(0, at), el("span", { className: "text-nowrap", text: word }), node.data.slice(at + word.length));
            }
        }
    }

    /** The least time "Checking for updates…" shows, so a check that fails at once still looks pressed. */
    const CHECK_SHOWN_FOR = 1000;

    /**
     * What the Update tab's status line says for the updater's state
     * (main/updater.js), and its tone: a failed check is a warning (it's
     * passing, and says why), a failed download is a danger.
     * @param {{ state: string, reason: string | null, error: string | null, version: string | null, percent: number | null }} status
     * @param {string} appName
     * @returns {{ text: string, percent?: string, tone?: "warning" | "danger", release?: { text: string, rest: string } }}
     */
    function updateMessage({ state, reason, error, version, percent }, appName) {
        switch (state) {
            case "idle":
                return { text: "Updates haven't been checked yet." };
            case "unavailable":
                return { text: reason === "not-packaged" ? "Updates are checked in the installed app." : `${appName} doesn't update itself.` };
            case "checking":
                return { text: "Checking for updates…" };
            case "none":
                return { text: "You're up to date." };
            case "available":
                // "Version x" links to the release's page, where there is one (releasePage()).
                return { text: `Version ${version} is available.`, release: { text: `Version ${version}`, rest: " is available." } };
            case "downloading":
                return { text: `Downloading version ${version}…`, percent: ` ${percent ?? 0}%` };
            case "downloaded":
                return { text: `Version ${version} has downloaded and will be installed when you close ${appName}.` };
            case "error":
                return error === "download"
                    ? { text: `Version ${version} couldn't be downloaded.`, tone: "danger" }
                    : { text: CHECK_FAILURES[reason] ?? CHECK_FAILURES.other, tone: "warning" };
            default:
                return { text: "" };
        }
    }

    /**
     * The Update tab: two cards. The first, under the version running, says
     * where the updates stand (a live region, its height kept, so nothing
     * jumps), with the download's bar under it while one runs, then Check for
     * Updates ("Checking…" while a check runs) and, when there's one to
     * download, Download Update. Once an update has downloaded, Restart Now
     * takes Check for Updates' place: it installs the update now
     * ("Restarting…"), after asking when the app says it's busy (mountShell's
     * busy). The second holds the preferences: the automatic downloads switch
     * (switchField()), whose help says what each way does, and the update
     * channel. Each change is kept as it's made, and the kit's main process
     * acts on it (a new channel checks again).
     * @param {HTMLElement} pane
     * @param {() => (string | null | Promise<string | null>)} [appBusy] - what the app is busy with, or null
     * @returns {{ showInfo(info: object): void, showSettings(settings: object): void, showStatus(status: object, appName: string): boolean }}
     */
    function buildUpdate(pane, appBusy) {
        const version = el("h3", { className: "update-version", attrs: { id: "update-version" } });
        const check = el("button", { className: "btn btn-secondary", text: "Check for Updates", attrs: { type: "button", id: "update-check" } });
        const statusText = el("span");
        // The percent is seen, not read out: a screen reader would announce every step of it.
        const statusPercent = el("span", { attrs: { "aria-hidden": "true" } });
        const status = el("p", { className: "update-status", attrs: { id: "update-status", role: "status" } }, [statusText, statusPercent]);
        const download = el("button", { className: "btn btn-primary update-download", text: "Download Update", attrs: { type: "button", id: "update-download", hidden: "" } });
        const restart = el("button", { className: "btn btn-primary update-restart", text: "Restart Now", attrs: { type: "button", id: "update-restart", hidden: "" } });
        // Only while a download runs, and gone the moment it ends: never a fade, never a bar left at 100%.
        const bar = progress({ label: "Download progress" });
        bar.element.classList.add("update-progress");
        bar.element.hidden = true;

        let appName = "";
        let repository = null;
        const autoSwitch = switchField({
            id: "update-auto",
            label: "Download updates automatically",
            help: {
                // Read each time the help is drawn: the app's name arrives with its info (showInfo).
                get on() {
                    return `Updates download by themselves and are installed when you close ${appName}.`;
                },
                off: "Updates are checked but not downloaded automatically. You'll be notified when one is available.",
            },
            onChange: (checked) => {
                keepNameWhole(autoHelp, appName);
                api?.setSettings({ autoDownloadUpdates: checked }).catch(() => {});
            },
        });
        autoSwitch.element.classList.add("update-row");
        const auto = autoSwitch.input;
        const autoHelp = autoSwitch.element.querySelector(".form-text");
        const setAuto = (checked) => {
            autoSwitch.set(checked);
            keepNameWhole(autoHelp, appName);
        };
        const channel = el("select", { className: "form-select update-channel", attrs: { id: "update-channel", "aria-describedby": "update-channel-help" } },
            UPDATE_CHANNELS.map(({ value, label }) => el("option", { text: label, attrs: { value } })));
        const channelHelp = el("div", { className: "form-text", attrs: { id: "update-channel-help" } });
        const showChannelHelp = () => {
            channelHelp.textContent = UPDATE_CHANNELS.find((c) => c.value === channel.value)?.help ?? "";
        };
        showChannelHelp();

        const card = (labelledBy, children) => el("section", { className: "card update-card", attrs: { "aria-labelledby": labelledBy } }, [el("div", { className: "card-body" }, children)]);
        pane.replaceChildren(el("div", { className: "update-tab" }, [
            card("update-version", [
                version,
                status,
                bar.element,
                el("div", { className: "update-actions" }, [check, restart, download]),
            ]),
            card("update-preferences", [
                el("h3", { className: "update-card-title", text: "Preferences", attrs: { id: "update-preferences" } }),
                autoSwitch.element,
                el("div", { className: "update-row" }, [
                    el("label", { className: "form-label", text: "Update channel", attrs: { for: "update-channel" } }),
                    channel,
                    channelHelp,
                ]),
            ]),
        ]));

        const api = bridge();
        // Check for Updates is busy while a check runs, however it was started: from here, the menu or the launch.
        let shown = null;
        let checkRestore = null;
        const checkBusy = (on) => {
            if (on && !checkRestore) checkRestore = busy(check, "Checking…");
            else if (!on && checkRestore) {
                checkRestore();
                checkRestore = null;
            }
        };
        check.addEventListener("click", () => {
            checkBusy(true);
            // The check's state comes back on update:status first; with none (it couldn't start), the label comes back now.
            Promise.resolve(api?.checkForUpdates()).catch(() => {}).finally(() => {
                if (shown !== "checking") checkBusy(false);
            });
        });
        download.addEventListener("click", () => api?.downloadUpdate().catch(() => {}));
        restart.addEventListener("click", async () => {
            restart.disabled = true;
            let restore = null;
            try {
                const reason = appBusy ? await appBusy() : null;
                const go = typeof reason !== "string" || reason === "" || await confirm({
                    title: "Restart Now?",
                    body: reason,
                    detail: `${appName} will close to install the update, and open again.`,
                    confirmLabel: "Restart Now",
                    variant: "warning",
                    icon: "restart_alt",
                });
                if (go) {
                    // Enabled first, so restore() gives it back enabled.
                    restart.disabled = false;
                    restore = busy(restart, "Restarting…");
                    await api?.installUpdate();
                }
            } catch {
                // The update still installs when the app closes.
            } finally {
                restore?.();
                restart.disabled = false;
            }
        });
        channel.addEventListener("change", () => {
            showChannelHelp();
            api?.setSettings({ updateChannel: channel.value }).catch(() => {});
        });

        return {
            showInfo(info) {
                appName = info.name;
                repository = info.repository ?? null;
                version.textContent = `Version ${info.version}`;
                setAuto(auto.checked);
            },
            showSettings(settings) {
                setAuto(settings.autoDownloadUpdates === true);
                if (UPDATE_CHANNELS.some((c) => c.value === settings.updateChannel)) channel.value = settings.updateChannel;
                showChannelHelp();
            },
            /** Show the updater's state; returns whether the update dot shows. */
            showStatus(next, appName) {
                const message = updateMessage(next, appName);
                const page = message.release && releasePage(repository, next);
                if (page) statusText.replaceChildren(externalLink(message.release.text, page), message.release.rest);
                else {
                    statusText.textContent = message.text;
                    keepNameWhole(statusText, appName);
                }
                statusPercent.textContent = message.percent ?? "";
                // Bootstrap's emphasis shades, which hold AA on the page in both themes (its plain ones don't on dark).
                status.classList.toggle("text-warning-emphasis", message.tone === "warning");
                status.classList.toggle("text-danger-emphasis", message.tone === "danger");
                shown = next.state;
                checkBusy(next.state === "checking");
                // A check can run unless there's no updater, one is running, or an update is downloading.
                check.disabled = ["unavailable", "checking", "downloading"].includes(next.state);
                // Once it has downloaded, Restart Now takes Check for Updates' place, and the focus with it.
                const downloaded = next.state === "downloaded";
                const moveFocus = downloaded && document.activeElement === check;
                check.hidden = downloaded;
                restart.hidden = !downloaded;
                if (moveFocus) restart.focus();
                download.hidden = !(next.state === "available" || (next.state === "error" && next.error === "download"));
                // Hidden at 0, so the next download's bar starts empty rather than shrinking from the last.
                const downloading = next.state === "downloading";
                bar.set(downloading ? next.percent ?? 0 : 0);
                bar.element.hidden = !downloading;
                // With no updater at all, its settings do nothing.
                const off = next.state === "unavailable" && next.reason === "off";
                auto.disabled = off;
                channel.disabled = off;
                return next.dot === true;
            },
        };
    }

    /**
     * The update dot, on an element: hidden unless an update is waiting, with
     * a text alternative, "Update available", that becomes part of the
     * element's name while it shows.
     * @param {HTMLElement} host
     * @returns {(shown: boolean) => void}
     */
    function updateDot(host) {
        const dot = el("span", { className: "update-dot", attrs: { "aria-hidden": "true", hidden: "" } });
        // Empty while there's no dot, so it's in no one's text: a tab's, or an item's tooltip.
        const said = el("span", { className: "visually-hidden" });
        host.append(dot, said);
        return (shown) => {
            dot.hidden = !shown;
            said.textContent = shown ? "Update available" : "";
        };
    }

    // -- Toasts ------------------------------------------------------------------

    /** Each toast type's glyph. */
    const TOAST_ICONS = { info: "info", success: "check_circle", warning: "warning", danger: "error" };

    /** The toast host: the page's own #toast-host if it has one, else made the first time a toast shows, a polite live region. */
    function toastHost() {
        return document.getElementById("toast-host")
            ?? document.body.appendChild(el("div", { className: "toast-host", attrs: { id: "toast-host", "aria-live": "polite" } }));
    }

    /** How long a toast has to show, in ms, to count as read out by a screen reader. */
    const TOAST_HEARD = 200;

    /** Since when each toast has shown. */
    const toastSince = new WeakMap();

    /** Each toast's own timer, to start as it shows. */
    const toastTimers = new WeakMap();

    /**
     * The toasts waiting to show, while a dialog opens or closes over the page
     * (null when none does). Nothing there can be read out for that moment, and
     * a live region reads out only what's put in it while it can be.
     * @type {HTMLElement[] | null}
     */
    let toastsWaiting = null;

    /**
     * Closes the dialog that's open if the app has taken its element out of the
     * page, which closes nothing by itself: null with none open (showModal()).
     * @type {(() => void) | null}
     */
    let closeIfRemoved = null;

    /** Show a toast now, or once the dialog opening or closing has. */
    function showToast(note) {
        // Straight after the element was removed, their host is still in it.
        closeIfRemoved?.();
        if (toastsWaiting) {
            toastsWaiting.push(note);
            return;
        }
        toastHost().append(note);
        toastSince.set(note, performance.now());
        toastTimers.get(note)?.();
    }

    /** Hold the toasts: one already read out stays, and isn't read again if it moves; one that can't have been waits. */
    function holdToasts(host) {
        toastsWaiting ??= [];
        const late = [];
        for (const note of [...host.children]) {
            if (performance.now() - (toastSince.get(note) ?? 0) >= TOAST_HEARD) {
                note.removeAttribute("role");
                note.setAttribute("aria-live", "off");
            } else {
                note.remove();
                // One dismissed already is done with.
                if (!note.classList.contains("leaving")) late.push(note);
            }
        }
        toastsWaiting.unshift(...late);
    }

    /** Show the toasts that waited, in the order they came. */
    function releaseToasts() {
        const waited = toastsWaiting ?? [];
        toastsWaiting = null;
        waited.forEach(showToast);
    }

    /**
     * Show the toasts over a dialog while it's open. A modal dialog is drawn
     * over everything outside it, which can't be pressed or read out
     * meanwhile, so their host goes inside. It moves only while the dialog is
     * still, since the dialog's transform would carry the toasts along: in
     * once the dialog has opened, and back out as it starts to close.
     * moveBefore() keeps a toast that's showing as it is, its timer and its
     * animation with it.
     * @param {HTMLDialogElement} dialog - Just opened.
     * @returns {{ leave(): void, closed(): void }} leave() puts the host back
     *   where it was, as the dialog starts to close; closed() once it has.
     */
    function toastsOver(dialog) {
        const host = toastHost();
        const home = host.parentNode;
        const next = host.nextSibling;
        let over = false;
        let left = false;
        holdToasts(host);
        const opened = Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished));
        // In case the animation doesn't end (a hidden page).
        Promise.race([opened, new Promise((resolve) => setTimeout(resolve, 1000))]).then(() => {
            if (left) return;
            // A dialog the app took out of the page as it opened leaves the toasts where they are.
            if (dialog.isConnected && host.isConnected) {
                over = true;
                dialog.moveBefore(host, null);
            }
            releaseToasts();
        });
        const leave = () => {
            if (left) return;
            left = true;
            // The page stays out of reach until the dialog has closed.
            holdToasts(host);
            if (!over || !dialog.contains(host)) return;
            // Where it was may have left the page meanwhile.
            const to = home.isConnected ? home : document.body;
            const before = next?.parentNode === to ? next : null;
            if (host.isConnected) to.moveBefore(host, before);
            // Out of the page with the dialog, where moveBefore() can't bring it back from.
            else to.insertBefore(host, before);
        };
        return {
            leave,
            closed() {
                leave();
                releaseToasts();
            },
        };
    }

    /** The most rows a toast's detail list shows; a last row says how many more there are. */
    const TOAST_DETAIL_LIMIT = 50;

    /** The most characters the last two words of a toast's message have, to go to the next line together. */
    const TOAST_PAIR_LIMIT = 40;

    /** A number for each toast's detail list, so its button can name it. */
    let toastDetails = 0;

    /**
     * A toast's action: a button beside the message that shows a list under
     * it (the files skipped, and why), and hides it again. The list is built
     * only when the button is first pressed, from action.items(), and holds
     * the first TOAST_DETAIL_LIMIT rows. Each row is text, or a name (in bold,
     * and the one thing in it that can be selected and copied) and a note.
     * The list is left out of the host's live region: the button says it's
     * open, and a screen reader reads it when it's reached.
     * @param {HTMLElement} body - The toast's message, which the button goes in; the list goes after it.
     * @param {{ label: string, items: () => (string | { name: string, note?: string })[] }} action
     */
    function toastAction(body, { label, items }) {
        const id = `toast-detail-${++toastDetails}`;
        const button = el("button", { className: "toast-action", text: label, attrs: { type: "button", "aria-expanded": "false", "aria-controls": id } });
        let list = null;
        button.addEventListener("click", () => {
            if (!list) {
                const rows = items();
                if (!Array.isArray(rows)) throw new Error("kit.ui.toast(): action.items() must return a list.");
                list = el("ul", { className: "toast-detail", attrs: { id, "aria-label": label, "aria-live": "off", tabindex: "0", hidden: "" } }, rows.slice(0, TOAST_DETAIL_LIMIT).map((row) => (
                    typeof row === "string"
                        ? el("li", { text: row })
                        : el("li", {}, [el("span", { className: "toast-detail-name", text: String(row.name) }), row.note ? ` — ${row.note}` : null])
                )));
                if (rows.length > TOAST_DETAIL_LIMIT) list.append(el("li", { className: "toast-detail-more", text: `and ${rows.length - TOAST_DETAIL_LIMIT} more` }));
                // Beside the message, not in it, so the toast's icon is centred on the message alone.
                body.after(list);
            }
            const open = list.hidden;
            list.hidden = !open;
            button.setAttribute("aria-expanded", String(open));
            button.textContent = open ? "Hide" : label;
        });
        // The button may be alone on the last line, but no word of the message is: its last two stay
        // together, and none is brought down to join the button. Not a pair with a long name in it,
        // which would only take more lines, nor one with no words before it, which has nowhere to go.
        const [last] = body.textContent.match(/\S+\s+\S+\s*$/) ?? [];
        if (last) {
            const before = body.textContent.slice(0, -last.length);
            const together = before.trim() !== "" && last.trim().length <= TOAST_PAIR_LIMIT;
            body.replaceChildren(before, el("span", { className: `toast-message-end${together ? " together" : ""}`, text: last }));
        }
        body.append(" ", button);
    }

    /**
     * Show a toast: something the person should know, but not answer. It
     * closes itself after --timing-toast (4.5 s), or when its close button is
     * pressed. A danger toast is announced at once (role="alert"); the rest
     * politely, through the host's live region. The message is text, never
     * markup. With an action (toastAction above), it stays until it's closed,
     * unless a timeout is given: an action no one can reach in time isn't one.
     * @param {string} message
     * @param {{ type?: "info" | "success" | "warning" | "danger", timeout?: number, action?: { label: string, items: () => (string | { name: string, note?: string })[] } }} [options]
     *   timeout: how long it stays, in ms; 0 keeps it until it's closed.
     * @returns {{ element: HTMLElement, close(): void }}
     */
    function toast(message, { type = "info", timeout, action } = {}) {
        if (typeof message !== "string" || message === "") throw new Error("kit.ui.toast(): the message must be text.");
        if (!Object.hasOwn(TOAST_ICONS, type)) throw new Error(`kit.ui.toast(): type must be one of ${Object.keys(TOAST_ICONS).join(", ")}.`);
        if (timeout !== undefined && !(Number.isFinite(timeout) && timeout >= 0)) throw new Error("kit.ui.toast(): timeout must be a number of ms, or 0.");
        if (action !== undefined && !(typeof action?.label === "string" && action.label !== "" && typeof action.items === "function")) {
            throw new Error("kit.ui.toast(): action must be { label, items }, items a function returning the list.");
        }
        const stay = timeout ?? (action ? 0 : parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--timing-toast")) || 4500);

        const close = el("button", { className: "toast-close", attrs: { type: "button", title: "Dismiss", "aria-label": "Dismiss" } }, [icon("close")]);
        const body = el("div", { className: "toast-body", text: message });
        if (action) toastAction(body, action);
        const note = el("div", { className: `toast-note toast-${type}`, attrs: type === "danger" ? { role: "alert" } : {} }, [
            icon(TOAST_ICONS[type], "toast-icon"),
            body,
            close,
        ]);

        let timer = null;
        let closed = false;
        function dismiss() {
            if (closed) return;
            closed = true;
            clearTimeout(timer);
            note.classList.add("leaving");
            // One still waiting to show never does.
            if (toastsWaiting) toastsWaiting = toastsWaiting.filter((waiting) => waiting !== note);
            const gone = () => note.remove();
            note.addEventListener("transitionend", gone, { once: true });
            // In case nothing transitions (reduced motion, a hidden page).
            setTimeout(gone, 1000);
        }
        close.addEventListener("click", dismiss);
        // Its time runs while it shows, not while it waits for a dialog to open or close, and from
        // the start again if it's put back: a window that's minimised can hold it for as long as it is.
        if (stay > 0) {
            toastTimers.set(note, () => {
                clearTimeout(timer);
                timer = setTimeout(() => {
                    if (!toastsWaiting?.includes(note)) dismiss();
                }, stay);
            });
        }
        showToast(note);
        return { element: note, close: dismiss };
    }

    // -- Confirm -----------------------------------------------------------------

    /** The variants a prompt's button may take: Bootstrap's, as DESIGN §6 uses them. */
    const BUTTON_VARIANTS = ["primary", "secondary", "success", "warning", "danger", "outline-secondary", "outline-danger"];

    /** The prompt or form showing now, or last shown, so the next waits for it: one at a time. */
    let prompts = Promise.resolve();

    /** The prompt's dialog, built the first time one is asked, and filled for each. */
    let dialogParts = null;

    function confirmDialog() {
        if (dialogParts) {
            // The app may have taken it out of the page.
            if (!dialogParts.dialog.isConnected) document.body.append(dialogParts.dialog);
            return dialogParts;
        }
        const glyph = icon("help_outline", "kit-dialog-icon");
        const title = el("span", { attrs: { id: "kit-dialog-title" } });
        const closeButton = el("button", { className: "btn-close", attrs: { type: "button", "aria-label": "Close" } });
        const body = el("p", { className: "kit-dialog-text", attrs: { id: "kit-dialog-body" } });
        const detail = el("p", { className: "kit-dialog-detail", attrs: { id: "kit-dialog-detail" } });
        const all = el("input", { className: "form-check-input", attrs: { type: "checkbox", id: "kit-dialog-all" } });
        const allLabel = el("label", { className: "form-check-label", attrs: { for: "kit-dialog-all" } });
        const allRow = el("div", { className: "form-check kit-dialog-all" }, [all, allLabel]);
        const footer = el("div", { className: "kit-dialog-footer" });
        const dialog = el("dialog", { className: "kit-dialog", attrs: { role: "alertdialog", "aria-modal": "true", "aria-labelledby": "kit-dialog-title", "aria-describedby": "kit-dialog-body kit-dialog-detail" } }, [
            el("div", { className: "kit-dialog-header" }, [el("h2", { className: "kit-dialog-title" }, [glyph, title]), closeButton]),
            el("div", { className: "kit-dialog-body" }, [body, detail, allRow]),
            footer,
        ]);
        document.body.append(dialog);
        dialogParts = { dialog, glyph, title, closeButton, body, detail, all, allLabel, allRow, footer };
        return dialogParts;
    }

    /**
     * Check a prompt's options, and put them in one shape: its buttons, left to
     * right, the answer each gives, the button that takes the focus, and the
     * answer every other way out gives (Escape, the backdrop, the close button).
     */
    function promptOf(options) {
        const fail = (message) => {
            throw new Error(`kit.ui.confirm(): ${message}`);
        };
        const { title, body, detail = null, icon: glyph = "help_outline", choices, applyToAll } = options ?? {};
        if (typeof title !== "string" || title === "") fail("title must be the question, in Title Case.");
        if (typeof body !== "string" || body === "") fail("body must be text.");
        if (detail !== null && (typeof detail !== "string" || detail === "")) fail("detail must be text, or left out.");
        if (typeof glyph !== "string" || glyph === "") fail("icon must be a Material Icons Round glyph.");
        const variant = (value, where) => {
            if (!BUTTON_VARIANTS.includes(value)) fail(`${where} must be one of ${BUTTON_VARIANTS.join(", ")}.`);
            return value;
        };

        if (choices === undefined) {
            if (applyToAll !== undefined || options.cancel !== undefined || options.defaultChoice !== undefined) fail("applyToAll, cancel and defaultChoice go with choices.");
            const { confirmLabel = "Confirm", cancelLabel = "Cancel", variant: confirmVariant = "primary" } = options;
            if (typeof confirmLabel !== "string" || confirmLabel === "") fail("confirmLabel must be text.");
            if (typeof cancelLabel !== "string" || cancelLabel === "") fail("cancelLabel must be text.");
            variant(confirmVariant, "variant");
            // Something risky or destructive is confirmed on purpose: the focus starts on Cancel.
            const risky = ["warning", "danger"].includes(confirmVariant);
            return {
                title, body, detail, glyph, batch: false, applyToAll: null,
                // The glyph takes a warning's or a danger's colour, as Dropgate's Upload Security Warning does.
                tone: risky ? confirmVariant : null,
                buttons: [{ value: false, label: cancelLabel, variant: "secondary" }, { value: true, label: confirmLabel, variant: confirmVariant }],
                cancel: false,
                focus: risky ? false : true,
            };
        }

        if (!Array.isArray(choices) || choices.length < 2) fail("choices must be a list of two or more.");
        const values = new Set();
        const buttons = choices.map((choice, i) => {
            const { value, label } = choice ?? {};
            if (typeof value !== "string" || value === "") fail(`choices[${i}].value must be a name for the answer.`);
            if (values.has(value)) fail(`choices[${i}].value "${value}" is taken.`);
            values.add(value);
            if (typeof label !== "string" || label === "") fail(`choices[${i}].label must be text.`);
            return { value, label, variant: variant(choice.variant ?? (value === options.defaultChoice ? "primary" : "secondary"), `choices[${i}].variant`) };
        });
        const { cancel = buttons[0].value, defaultChoice = buttons[buttons.length - 1].value } = options;
        if (!values.has(cancel)) fail(`cancel "${cancel}" isn't one of the choices.`);
        if (!values.has(defaultChoice)) fail(`defaultChoice "${defaultChoice}" isn't one of the choices.`);
        if (applyToAll !== undefined && applyToAll !== false && !(applyToAll === true || (typeof applyToAll === "string" && applyToAll !== ""))) {
            fail("applyToAll must be true, or the checkbox's label.");
        }
        return {
            title, body, detail, glyph, tone: null, batch: true, buttons, cancel, focus: defaultChoice,
            applyToAll: applyToAll === true ? "Apply to All Remaining" : applyToAll || null,
        };
    }

    /**
     * Show a kit dialog, a prompt's or a form's, as a modal, and wire its ways
     * out, so the two can't drift: answer(value) fades it out, then closes it;
     * Escape and the close button answer cancel, and so does a click on the
     * backdrop where backdrop is true. Closing is what calls onClosed, with
     * the answer. A modal <dialog> gives the focus back to what had it once it
     * closes, by itself. focus() gives what the focus may start on, the first
     * that takes it. Toasts show over the dialog while it's open. If the app
     * takes its element out of the page, even to put it back, that answers cancel
     * too, unless it was answered already.
     * @param {HTMLDialogElement} dialog
     * @param {{ closeButton: HTMLElement, cancel: any, backdrop: boolean, focus: () => HTMLElement[], onClosed: (value: any) => void }} how
     * @returns {(value: any) => void} answer
     */
    function showModal(dialog, { closeButton, cancel, backdrop, focus, onClosed }) {
        let answered = null;
        let fallback = null;
        let toasts = null;
        let pressedOutside = false;

        /** Answer, and close: faded out, then closed (closing is what resolves the dialog). */
        function answer(value) {
            if (answered !== null || !dialog.open) return;
            answered = { value };
            toasts.leave();
            dialog.classList.add("leaving");
            const shut = () => {
                dialog.removeEventListener("transitionend", faded);
                if (dialog.open) dialog.close();
            };
            // The dialog's own fade, not a button's hover colour ending inside it.
            const faded = (event) => {
                if (event.target === dialog && event.propertyName === "opacity") shut();
            };
            dialog.addEventListener("transitionend", faded);
            // In case nothing transitions (reduced motion, a hidden page).
            fallback = setTimeout(shut, 1000);
        }
        const onCancel = (event) => {
            // Escape: faded out like any other answer. Pressed again before it's gone, Chromium
            // may close the dialog itself, which onClose answers the same way.
            event.preventDefault();
            answer(cancel);
        };
        const outside = (event) => {
            if (event.target !== dialog) return false;
            const box = dialog.getBoundingClientRect();
            return !(event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom);
        };
        const onPress = (event) => {
            pressedOutside = outside(event);
        };
        // Pressed and let go there: a drag that ends on the backdrop, such as one selecting a toast's text, is no answer.
        const onBackdrop = (event) => {
            if (pressedOutside && outside(event)) answer(cancel);
        };
        const onCloseButton = () => answer(cancel);
        function onClose() {
            // Not left to close the next dialog, which may open in this one's place at once.
            clearTimeout(fallback);
            removals.disconnect();
            closeIfRemoved = null;
            toasts.closed();
            dialog.removeEventListener("cancel", onCancel);
            dialog.removeEventListener("pointerdown", onPress);
            dialog.removeEventListener("click", onBackdrop);
            dialog.removeEventListener("close", onClose);
            closeButton.removeEventListener("click", onCloseButton);
            dialog.classList.remove("leaving");
            onClosed(answered ? answered.value : cancel);
        }
        dialog.addEventListener("cancel", onCancel);
        if (backdrop) {
            dialog.addEventListener("pointerdown", onPress);
            dialog.addEventListener("click", onBackdrop);
        }
        dialog.addEventListener("close", onClose);
        closeButton.addEventListener("click", onCloseButton);

        const removals = new MutationObserver(() => closeIfRemoved?.());
        const hadFocus = document.activeElement;
        dialog.showModal();
        toasts = toastsOver(dialog);
        closeIfRemoved = () => {
            // Put back, it's open but no longer modal.
            if (!dialog.open || dialog.matches(":modal")) return;
            toasts.leave();
            // Its close event comes as it does for any other, and onClose does the rest, bar the focus: Chromium
            // gives it back only from a modal dialog.
            dialog.close();
            if (document.activeElement === document.body && hadFocus?.isConnected) hadFocus.focus({ preventScroll: true });
        };
        removals.observe(document, { childList: true, subtree: true });
        // One that's hidden, disabled or can't take the focus is passed over.
        for (const control of focus()) {
            const before = document.activeElement;
            control.focus();
            // Taken, or sent on elsewhere by the app.
            if (document.activeElement === control || document.activeElement !== before) break;
        }
        return answer;
    }

    /**
     * Show one prompt, and resolve with its answer once it's closed.
     * @param {ReturnType<typeof promptOf>} prompt
     */
    function ask(prompt) {
        const parts = confirmDialog();
        const { dialog, glyph, title, closeButton, body, detail, all, allLabel, allRow, footer } = parts;
        glyph.textContent = prompt.glyph;
        glyph.className = `material-icons-round kit-dialog-icon${prompt.tone ? ` text-${prompt.tone}` : ""}`;
        title.textContent = prompt.title;
        body.textContent = prompt.body;
        detail.textContent = prompt.detail ?? "";
        detail.hidden = !prompt.detail;
        allRow.hidden = !prompt.applyToAll;
        allLabel.textContent = prompt.applyToAll ?? "";
        all.checked = false;
        delete all.dataset.kitTick;
        /** The prompt's answer, once it's shown. */
        let answer = null;
        const buttons = prompt.buttons.map(({ value, label, variant }) => {
            const button = el("button", { className: `btn btn-${variant}`, text: label, attrs: { type: "button" } });
            button.addEventListener("click", () => answer(value));
            return [value, button];
        });
        footer.replaceChildren(...buttons.map(([, button]) => button));

        return new Promise((resolve) => {
            answer = showModal(dialog, {
                closeButton,
                cancel: prompt.cancel,
                backdrop: true,
                focus: () => [buttons.find(([value]) => value === prompt.focus)[1]],
                onClosed: (value) => {
                    const reply = prompt.batch ? { choice: value, all: all.checked } : value;
                    // It's off the screen, and the next prompt fills it again: nothing it said stays in the page.
                    for (const part of [title, body, detail, allLabel]) part.textContent = "";
                    footer.replaceChildren();
                    resolve(reply);
                },
            });
        });
    }

    /**
     * Ask a question only the person can answer, in a modal over the page,
     * and resolve with the answer. Prompts are asked one at a time: one asked
     * while another, or a form (dialog()), shows waits until that's answered.
     *
     *     if (!await kit.ui.confirm({ title: "Large Frame Export", body: "This writes about 4,000 images.",
     *                                 detail: "Narrow the range if that's more than you meant.",
     *                                 confirmLabel: "Write Them", variant: "warning", icon: "burst_mode" })) return;
     *
     * resolves true on the confirm button, and false every other way out:
     * Cancel, Escape, the backdrop, the close button. The focus starts on the
     * confirm button, or on Cancel when the variant is warning or danger, when
     * the glyph takes the variant's colour too. It's drawn as Dropgate's Upload
     * Security Warning is: the body in the page's text, a detail under it in
     * small grey text, Cancel a filled grey button.
     *
     * The batch form, for a question asked of each item in a batch, takes the
     * answers as choices, left to right, and an Apply to All Remaining checkbox:
     *
     *     const { choice, all } = await kit.ui.confirm({
     *         title: "File Already Exists", body: "clip.mp4 already exists.",
     *         choices: [{ value: "cancelAll", label: "Cancel All" }, { value: "skip", label: "Skip This File" },
     *                   { value: "overwrite", label: "Overwrite" }, { value: "unique", label: "Save as New" }],
     *         cancel: "cancelAll", defaultChoice: "unique", applyToAll: true,
     *     });
     *
     * It resolves { choice, all }: the choice's value, and whether the box was
     * ticked. cancel is the answer every other way out gives (the first choice
     * if not given); defaultChoice takes the focus, in btn-primary (the last
     * choice if not given). Each choice is btn-secondary unless it names its
     * variant. Everything is text, never markup.
     * @returns {Promise<boolean | { choice: string, all: boolean }>}
     */
    function confirm(options) {
        const prompt = promptOf(options);
        const answer = prompts.then(() => ask(prompt));
        prompts = answer.then(() => {}, () => {});
        return answer;
    }

    // -- Dialog ------------------------------------------------------------------

    /** What kit.ui.dialog() takes, and what each of its actions takes. */
    const DIALOG_OPTIONS = ["title", "icon", "body", "actions", "wide", "focus", "note"];
    const DIALOG_ACTION = ["label", "value", "variant", "cancel", "close"];

    /** Each form dialog's number, for its title's id. */
    let formDialogs = 0;

    /** Check a form dialog's options, and put its actions in one shape. */
    function formOf(options) {
        const fail = (message) => {
            throw new Error(`kit.ui.dialog(): ${message}`);
        };
        if (options === null || typeof options !== "object") fail("it takes { title, icon, body, actions }.");
        const extra = Object.keys(options).find((key) => !DIALOG_OPTIONS.includes(key));
        if (extra !== undefined) fail(`it has no option "${extra}".`);
        const { title, icon: glyph, body, actions, wide = false, focus = null, note = null } = options;
        if (typeof title !== "string" || title === "") fail("title must be the dialog's name, in Title Case.");
        if (typeof glyph !== "string" || glyph === "") fail("icon must be a Material Icons Round glyph.");
        const parts = Array.isArray(body) ? body : [body];
        if (parts.length === 0 || !parts.every((part) => part instanceof Element)) fail("body must be the app's own elements: an element, or a list of them.");
        if (typeof wide !== "boolean") fail("wide must be true or false.");
        if (focus !== null && typeof focus !== "function" && !(focus instanceof HTMLElement && parts.some((part) => part.contains(focus)))) {
            fail("focus must be an element in the body, or a function returning one of the dialog's.");
        }
        if (note !== null && typeof note !== "string") fail("note must be text, or left out.");
        if (!Array.isArray(actions) || actions.length === 0) fail("actions must be a list of one or more { label, value, variant }.");
        const values = new Map();
        const checked = actions.map((action, i) => {
            if (action === null || typeof action !== "object") fail(`actions[${i}] must be { label, value, variant }.`);
            const unknown = Object.keys(action).find((key) => !DIALOG_ACTION.includes(key));
            if (unknown !== undefined) fail(`actions[${i}] has no option "${unknown}".`);
            const { label, value, variant = "secondary", cancel = false, close = true } = action;
            if (typeof label !== "string" || label === "") fail(`actions[${i}].label must be text.`);
            if (value === undefined) fail(`actions[${i}].value must be given: it's what dialog.closed resolves with.`);
            if (values.has(value)) fail(`actions[${i}].value is actions[${values.get(value)}]'s already.`);
            values.set(value, i);
            if (!BUTTON_VARIANTS.includes(variant)) fail(`actions[${i}].variant must be one of ${BUTTON_VARIANTS.join(", ")}.`);
            if (typeof cancel !== "boolean") fail(`actions[${i}].cancel must be true or false.`);
            if (typeof close !== "boolean") fail(`actions[${i}].close must be true or false.`);
            if (cancel && !close) fail(`actions[${i}] is the cancel action, which always closes: leave close out.`);
            return { label, value, variant, cancel, close };
        });
        if (checked.filter((action) => action.cancel).length > 1) fail("only one action can be the cancel action.");
        if (checked.filter((action) => action.variant === "primary").length > 1) fail("only one action can be primary.");
        return { title, glyph, body: parts, actions: checked, wide, focus, note };
    }

    /** Whether Enter in a control presses the primary button: a field typed in on one line. */
    const enterPresses = (target) => target instanceof HTMLInputElement && !NOT_TYPED.test(target.type);

    /** The controls a form dialog's focus can start on: its first field, by these. */
    const FIELDS = "input:not([type=hidden]), select, textarea";

    /** Whether a field isn't shown, so nobody can fill it in. One in a closed settings card or <details> can be: it only needs opening. */
    const isHidden = (field) => field.getClientRects().length === 0
        || (getComputedStyle(field).visibility !== "visible" && (!field.closest(".kit-settings-card-body[inert]") || field.closest(".invisible") !== null));

    /**
     * Whether a field marked required has nothing in it: no text but spaces,
     * nothing chosen, a box not ticked. A wrong value isn't nothing, nor is
     * "(Mixed)", which is an answer: leave each as it is.
     */
    function isMissing(field) {
        if (field.matches(":disabled") || isHidden(field)) return false;
        // Half a date, or letters in a number box: its value is "", but something is typed.
        if (field.validity.badInput || field.indeterminate || mixedFields.get(field)?.mixed) return false;
        // The browser passes over a read-only field, such as a folder's beside its Browse button, and takes spaces for text.
        const text = field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && !NOT_TYPED.test(field.type));
        return text ? field.value.trim() === "" : field.validity.valueMissing;
    }

    /**
     * A small form in a modal over the page, for an app's own options: the
     * title with its glyph, the app's own elements, and its buttons.
     *
     *     const dialog = kit.ui.dialog({
     *         title: "Advanced Options",                      // Title Case
     *         icon: "tune",
     *         body: [nameLine, lifetimeRow, downloadsRow],   // the app's own elements
     *         actions: [
     *             { label: "Cancel", value: false, cancel: true },
     *             { label: "Apply", value: true, variant: "primary" },
     *         ],
     *     });
     *     dialog.action(true).disabled = !valid;   // off while a value is wrong; the kit sees to an empty required field
     *     if (await dialog.closed) apply();
     *
     * It's drawn and animated as confirm()'s prompt (kit-dialog), a native
     * modal <dialog> named by its title. The actions are left to right, each
     * btn-secondary unless it names its variant; one may be primary, which
     * Enter in a field presses (unless it's disabled), and one may be the
     * cancel action. closed resolves with the value of the action pressed,
     * or with the cancel action's for Escape or the close button (false
     * with none). A click on the backdrop doesn't close it: what was typed
     * isn't thrown away. While a field in the body marked required is empty,
     * the primary button is off, whatever the app has set its disabled to.
     * An action with close: false doesn't close it either:
     * the app hears it (action(value)) and calls close(value) once it's done.
     * The focus starts on the first field (or the primary button, or the
     * last), and goes back to what had it on close. It waits its turn with
     * the kit's prompts: one prompt or form at a time. It's in the page only
     * while it shows.
     *
     * wide: true makes room for a picture: 960px, or the --dialog-width the
     * app's CSS gives the element, within the window. focus is what the focus
     * starts on instead, an element in the body, or a function returning one
     * (an action's button, say). note is a short line at the left of the
     * buttons, read out as note.set(text, { wrong }) changes it.
     * @returns {{ element: HTMLDialogElement, note: { element: HTMLElement, set(text: string, how?: { wrong?: boolean }): void } | null, action(value: any): HTMLButtonElement, close(value: any): void, closed: Promise<any> }}
     */
    function dialog(options) {
        const form = formOf(options);
        const titleId = `kit-form-dialog-${++formDialogs}-title`;
        const closeButton = el("button", { className: "btn-close", attrs: { type: "button", "aria-label": "Close" } });
        const buttons = new Map(form.actions.map(({ label, value, variant, close }) => {
            const button = el("button", { className: `btn btn-${variant}`, text: label, attrs: { type: "button" } });
            if (close) button.addEventListener("click", () => answer?.(value));
            return [value, button];
        }));
        const noteLine = form.note === null ? null
            : el("div", { className: "kit-dialog-note", text: form.note, attrs: { id: titleId.replace("title", "note"), role: "status" } });
        const element = el("dialog", { className: `kit-dialog kit-form-dialog${form.wide ? " kit-dialog-wide" : ""}`, attrs: { "aria-modal": "true", "aria-labelledby": titleId } }, [
            el("div", { className: "kit-dialog-header" }, [
                el("h2", { className: "kit-dialog-title" }, [icon(form.glyph, "kit-dialog-icon"), el("span", { text: form.title, attrs: { id: titleId } })]),
                closeButton,
            ]),
            el("div", { className: "kit-dialog-body" }, form.body),
            el("div", { className: "kit-dialog-footer" }, [noteLine, ...buttons.values()]),
        ]);
        const bodyPart = element.querySelector(".kit-dialog-body");
        const cancel = form.actions.find((action) => action.cancel)?.value ?? false;
        const primary = buttons.get(form.actions.find((action) => action.variant === "primary")?.value);

        // The primary button sits in a fieldset of its own, which the kit disables while a required field is empty.
        // The button's own disabled stays the app's, and kit.ui.busy()'s: neither can turn on what the other has off.
        const gate = el("fieldset", { className: "kit-dialog-primary", attrs: { role: "presentation" } });
        if (primary) {
            primary.replaceWith(gate);
            gate.append(primary);
        }
        const look = () => {
            gate.disabled = [...bodyPart.querySelectorAll(":required")].some(isMissing);
        };
        // Before each frame is drawn, as a value set by the app's code, or a class that hides a row, sends no event.
        const keepLooking = () => {
            if (finished) return;
            look();
            requestAnimationFrame(keepLooking);
        };
        // And at the press itself, for a field emptied since the last frame.
        element.addEventListener("click", (event) => {
            if (!primary?.contains(event.target)) return;
            look();
            if (gate.disabled) event.stopImmediatePropagation();
        }, { capture: true });

        element.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" || event.isComposing || !enterPresses(event.target)) return;
            event.preventDefault();
            // Typed, then Enter, in one frame: looked at again first.
            look();
            if (primary && !primary.matches(":disabled")) primary.click();
        });

        /** Its answer while it shows; null before and after. */
        let answer = null;
        /** The app's close(), called while it was still being shown. */
        let early = null;
        let finished = false;
        let resolve;
        const closed = new Promise((done) => {
            resolve = done;
        });
        function finish(value) {
            if (finished) return;
            finished = true;
            answer = null;
            element.remove();
            resolve(value);
        }

        const shown = prompts.then(() => {
            // Closed by the app before its turn: it never shows.
            if (finished) return;
            document.body.append(element);
            /** What the app asked for. Its mistake mustn't leave a form that can't be answered. */
            const asked = () => {
                try {
                    const wanted = typeof form.focus === "function" ? form.focus() : form.focus;
                    return wanted instanceof HTMLElement && element.contains(wanted) ? [wanted] : [];
                } catch (err) {
                    console.error("kit.ui.dialog(): focus threw:", err);
                    return [];
                }
            };
            answer = showModal(element, {
                closeButton,
                cancel,
                backdrop: false,
                focus: () => {
                    // It's on the screen by now, so what's hidden is known, and the button is right before the focus looks for a place.
                    look();
                    return [
                        ...asked(),
                        ...bodyPart.querySelectorAll(FIELDS),
                        ...(primary ? [primary] : []),
                        ...[...buttons.values()].reverse(),
                        closeButton,
                    ];
                },
                onClosed: finish,
            });
            if (primary) keepLooking();
            if (early) answer(early.value);
            return closed;
        });
        prompts = shown.then(() => {}, () => {});

        return {
            element,
            /** The line beside the buttons, or null. set() changes what it says, wrong in the danger colour. */
            note: noteLine && {
                element: noteLine,
                set(text, { wrong = false } = {}) {
                    if (typeof text !== "string") throw new Error("kit.ui.dialog(): note.set() takes text.");
                    if (noteLine.textContent !== text) noteLine.textContent = text;
                    noteLine.classList.toggle("text-danger-emphasis", wrong);
                },
            },
            /** The button of the action with this value, for the app to turn on and off, or to hear. Its disabled is only what the app set. */
            action(value) {
                if (!buttons.has(value)) throw new Error("kit.ui.dialog(): action() takes one of the actions' values.");
                const button = buttons.get(value);
                // Right as it's handed over: a field just filled in by the app's code mustn't keep it from being pressed or focused.
                if (button === primary) look();
                return button;
            },
            /** Close it with this value, faded out as a button does; before its turn, it never shows. */
            close(value) {
                if (value === undefined) throw new Error("kit.ui.dialog(): close() takes the value dialog.closed resolves with.");
                if (answer) answer(value);
                else if (element.isConnected) early ??= { value };
                else finish(value);
            },
            closed,
        };
    }

    /** The Credits tab, from app:get-info: the logo, name and version, the credit lines, then donating and the source. */
    function fillCredits(pane, { name, version, repository, credits }, logo) {
        const heading = el("div", { className: "credits-heading" }, [
            logo ? el("img", { className: "credits-logo", attrs: { src: logo, alt: "" } }) : null,
            el("h3", { className: "credits-name", text: `${name} v${version}` }),
        ]);
        const line = (parts) => el("p", {}, ["• ", ...parts.map((part) => (typeof part === "string" ? part : externalLink(part.text, part.href)))]);
        const button = (text, href) => {
            const b = el("button", { className: "btn credits-btn", text, attrs: { type: "button" } });
            b.addEventListener("click", () => openExternal(href));
            return b;
        };
        const host = (href) => new URL(href).hostname.replace(/^www\./, "");

        pane.replaceChildren(el("div", { className: "credits" }, [
            heading,
            ...credits.lines.map(line),
            (credits.donate || repository) && el("hr"),
            credits.donate && line(["If you enjoy this software, consider donating to support development!"]),
            credits.donate && button(["buymeacoff.ee", "buymeacoffee.com"].includes(host(credits.donate)) ? "Donate on Buy Me a Coffee" : "Donate", credits.donate),
            repository && button(host(repository) === "github.com" ? "View Source Code on GitHub" : "View Source Code", repository),
        ]));
    }

    // -- The bottom bar --------------------------------------------------------

    /** The gap between the bar and a panel over it, and the least between a panel and the window's sides. */
    const PANEL_GAP = 6;
    const PANEL_EDGE = 8;

    /** What can take the focus in a panel, for Tab past its last control (or before its first). */
    const FOCUSABLE = "button, a[href], input, select, textarea, summary, [contenteditable], [tabindex]:not([tabindex='-1'])";

    /**
     * The bar along the window's bottom, under the whole frame, and its items:
     * each a borderless button the app fills, named by its label and its
     * content, opening a non-modal panel above it, which the app fills too.
     * Hidden until shown.
     * @param {{ items: { id: string, label: string, live?: boolean, panel: { label: string, width: number } }[] }} options
     * @param {HTMLElement} frame - the app's frame, which takes the rest of the window while the bar shows
     * @param {(message: string) => never} fail
     */
    function buildStatusBar({ items }, frame, fail) {
        const bar = el("footer", { className: "kit-statusbar", attrs: { hidden: "" } });
        const entries = new Map();
        /** The item whose panel is open: one at a time. */
        let open = null;

        function place(entry) {
            const width = Math.min(entry.width, innerWidth - 2 * PANEL_EDGE);
            const left = Math.max(PANEL_EDGE, Math.min(entry.button.getBoundingClientRect().left, innerWidth - PANEL_EDGE - width));
            entry.dialog.style.width = `${width}px`;
            entry.dialog.style.left = `${left}px`;
            entry.dialog.style.bottom = `${bar.offsetHeight + PANEL_GAP}px`;
        }

        function openPanel(entry) {
            if (open === entry) return;
            if (open) closePanel(open);
            open = entry;
            entry.button.setAttribute("aria-expanded", "true");
            entry.dialog.hidden = false;
            place(entry);
            entry.dialog.focus();
        }

        /** Close a panel; with focusBack, the focus goes back to its item (Escape, Close, Tab), and otherwise stays where it went. */
        function closePanel(entry, { focusBack = false } = {}) {
            if (open !== entry) return;
            open = null;
            entry.dialog.hidden = true;
            entry.button.setAttribute("aria-expanded", "false");
            if (focusBack) entry.button.focus();
        }

        for (const { id, label, live = false, panel } of items) {
            const base = `kit-statusbar-${id}`;
            // Named by its label, then what the app shows in it: "Connection wg-amsterdam 198.51.100.23".
            const name = el("span", { text: label, attrs: { id: `${base}-label`, hidden: "" } });
            const button = el("button", {
                className: "kit-statusbar-item",
                attrs: { type: "button", id: base, "aria-haspopup": "dialog", "aria-expanded": "false", "aria-controls": `${base}-panel`, "aria-labelledby": `${base}-label ${base}` },
            });
            // Read out as it changes only where the app asks: the bar itself isn't a live region.
            if (live) {
                button.setAttribute("aria-live", "polite");
                button.setAttribute("aria-atomic", "true");
            }
            const close = el("button", { className: "kit-statusbar-close", attrs: { type: "button", title: "Close", "aria-label": "Close" } }, [icon("close")]);
            const body = el("div", { className: "kit-statusbar-panel-body" });
            const dialog = el("div", {
                className: "kit-statusbar-panel",
                attrs: { id: `${base}-panel`, role: "dialog", "aria-label": panel.label, tabindex: "-1", hidden: "" },
            }, [close, body]);
            bar.append(name, button, dialog);
            const entry = { button, dialog, width: panel.width };

            button.addEventListener("click", () => {
                if (open === entry) closePanel(entry);
                else openPanel(entry);
            });
            close.addEventListener("click", () => closePanel(entry, { focusBack: true }));
            dialog.addEventListener("keydown", (event) => {
                if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    closePanel(entry, { focusBack: true });
                    return;
                }
                if (event.key !== "Tab") return;
                // Tab past its last control, or Shift+Tab before its first, leaves it, closed, for its item.
                // A closed settings card's fields aren't among them: hidden, or inert while it slides shut.
                const controls = [...dialog.querySelectorAll(FOCUSABLE)]
                    .filter((node) => !node.disabled && !node.closest("[inert]") && node.checkVisibility({ visibilityProperty: true }));
                const edge = event.shiftKey ? controls[0] : controls[controls.length - 1];
                // What has the focus now, not the key's target: a menu in here gives its focus to its button first.
                const from = document.activeElement;
                if (controls.length === 0 || from === edge || (event.shiftKey && from === dialog)) {
                    event.preventDefault();
                    closePanel(entry, { focusBack: true });
                }
            });
            // The focus gone somewhere else (a click on a control, a prompt): never left open behind it.
            dialog.addEventListener("focusout", (event) => {
                const to = event.relatedTarget;
                if (to && !dialog.contains(to) && to !== button) closePanel(entry);
            });

            entries.set(id, {
                button,
                panel: body,
                open() {
                    if (bar.hidden) fail(`statusBar.item("${id}").open(): the bar is hidden; show it first.`);
                    // Out of sight in full screen, where a panel would open behind the page's back.
                    if (!frame.classList.contains(FULL_SCREEN)) openPanel(entry);
                },
                close() {
                    closePanel(entry, { focusBack: dialog.contains(document.activeElement) });
                },
                get opened() {
                    return open === entry;
                },
            });
        }

        // A click outside the open panel and its item closes it, leaving the focus where the click put it.
        document.addEventListener("pointerdown", (event) => {
            if (open && !open.dialog.contains(event.target) && !open.button.contains(event.target)) closePanel(open);
        }, true);
        addEventListener("resize", () => open && place(open));

        frame.after(bar);
        /** Close the panel that's open, if one is. */
        const closeOpen = () => open && closePanel(open);
        const api = {
            show(visible) {
                if (typeof visible !== "boolean") fail("statusBar.show() takes true or false.");
                if (!visible) closeOpen();
                bar.hidden = !visible;
                frame.classList.toggle("kit-with-statusbar", visible);
            },
            item(id) {
                if (!entries.has(id)) fail(`statusBar has no item "${id}".`);
                return entries.get(id);
            },
        };
        return { api, element: bar, closeOpen };
    }

    // -- The shell -------------------------------------------------------------

    /**
     * The Escapes a grid of cards has used to clear its selection, so they
     * don't leave full screen too. Kept here, not said with preventDefault():
     * the app's own Escape shortcuts (kit.keys.onKey()) still hear them.
     */
    const usedEscapes = new WeakSet();

    /** The frame's class in full screen, and the one it has too while the view showing is an edge-to-edge one (kit.css). */
    const FULL_SCREEN = "kit-full-screen";
    const EDGE_TO_EDGE = "kit-edge-to-edge";

    /**
     * Build the app's frame around its sections: the nav rail, the header and
     * the Settings view. See the top of this file.
     * @returns {{ showView(view: string): void, showSettings(tab?: string, options?: { focus?: boolean }): void, ready: Promise<void>,
     *   setFullScreen(on: boolean): Promise<void>, readonly fullScreen: boolean,
     *   statusBar: null | { show(visible: boolean): void, item(id: string): { button: HTMLButtonElement, panel: HTMLElement, open(): void, close(): void, opened: boolean } } }}
     */
    function mountShell(options) {
        checkOptions(options);
        const { title, sections = [], toolbar, dock, settingsTabs = [], credits = {}, onViewChange, onFullScreenChange, busy, statusBar } = options;
        if (document.querySelector(".app-frame")) throw new Error("kit.ui.mountShell() was called twice.");

        // The rail: the app's sections, then Settings, then Collapse.
        const rail = el("nav", { className: "nav-rail", attrs: { id: "nav-rail", "aria-label": "Sections" } });
        const railItem = (view, label, glyph, extra = "") => el("button", {
            className: `nav-item ${extra}`.trim(),
            attrs: { type: "button", "data-view": view },
        }, [icon(glyph, "nav-icon"), el("span", { className: "nav-label", text: label })]);
        const settingsItem = railItem("settings", "Settings", "settings", "nav-settings");
        const items = [
            ...sections.map(({ view, label, icon: glyph }) => railItem(view, label, glyph)),
            settingsItem,
        ];
        const collapseLabel = el("span", { className: "nav-label", text: "Collapse" });
        const collapse = el("button", {
            className: "nav-collapse",
            attrs: { type: "button", "aria-expanded": "true", "aria-controls": "nav-rail" },
        }, [icon("chevron_left", "nav-icon"), collapseLabel]);
        rail.append(...items, collapse);

        // The column: the header, then each view.
        const settings = buildSettings([
            ...settingsTabs.map(({ id, label }) => ({ id, label })),
            { id: "update", label: "Update" },
            { id: "credits", label: "Credits" },
        ], () => checkIfSeen());
        const views = new Map([...sections.map(({ view, element }) => [view, element]), ["settings", settings.view]]);
        // The toolbar is for the app's sections: hidden on Settings (kit.css).
        toolbar?.classList.add("app-toolbar");
        dock?.classList.add("app-dock");
        const header = el("header", { className: "app-header" }, [el("h1", { className: "app-title", text: title }), toolbar]);
        const shell = el("div", { className: "app-shell" }, [
            header,
            el("main", { className: "app-content" }, [...views.values()]),
            dock,
        ]);
        for (const [view, element] of views) {
            element.classList.add("kit-view");
            element.dataset.view = view;
        }
        const frame = el("div", { className: "app-frame" }, [rail, shell]);
        document.body.prepend(frame);
        const bar = statusBar ? buildStatusBar(statusBar, frame, (message) => {
            throw new Error(`kit.ui.mountShell(): ${message}`);
        }) : null;

        for (const { id, render } of settingsTabs) render(settings.pane(id));

        // Settings > Update, and the update dot on the rail's Settings and on the Update tab.
        let appName = title;
        const update = buildUpdate(settings.pane("update"), busy);
        const dots = [updateDot(settingsItem), updateDot(settings.tab("update"))];
        let toasted = null;
        // "Checking for updates…" shows for CHECK_SHOWN_FOR at least: what comes sooner waits for it (the latest only).
        let checkingSince = 0;
        let held = null;
        let latest = null;
        function showUpdate(status, { pushed = false } = {}) {
            clearTimeout(held);
            latest = status;
            checkIfSeen();
            if (status.state === "checking") {
                checkingSince = Date.now();
            } else if (checkingSince) {
                const wait = checkingSince + CHECK_SHOWN_FOR - Date.now();
                if (wait > 0) {
                    held = setTimeout(() => showUpdate(status, { pushed }), wait);
                    return;
                }
                checkingSince = 0;
            }
            const dot = update.showStatus(status, appName);
            for (const show of dots) show(dot);
            // One toast, when an update downloads by itself while the app is open.
            if (pushed && status.state === "downloaded" && status.auto && toasted !== status.version) {
                toasted = status.version;
                toast(`Version ${status.version} has downloaded and will be installed when you close ${appName}.`);
            }
        }

        /**
         * Settings > Update on screen while the launch check waits: it runs
         * now, so the tab says where the updates stand rather than that
         * they haven't been checked. The window is up to show what it finds.
         */
        function checkIfSeen() {
            if (latest?.state === "idle" && latest.pending && current === "settings" && settings.selected() === "update") {
                latest = { ...latest, pending: false };
                bridge()?.checkForUpdates().catch(() => {});
            }
        }

        // An edge-to-edge view in full screen has the dock over it. A picture could be any colour, so the dock is
        // dark in both themes meanwhile, and so is everything in it.
        const edgeToEdge = new Set(sections.filter((section) => section.edgeToEdge).map(({ view }) => view));
        /** The theme the app gave its dock itself, if any. */
        let dockTheme = null;
        function fitScreen() {
            const on = full && edgeToEdge.has(current);
            if (on === frame.classList.contains(EDGE_TO_EDGE)) return;
            frame.classList.toggle(EDGE_TO_EDGE, on);
            if (!dock) return;
            if (on) {
                dockTheme = dock.getAttribute("data-bs-theme");
                dock.setAttribute("data-bs-theme", "dark");
            } else if (dockTheme === null) dock.removeAttribute("data-bs-theme");
            else dock.setAttribute("data-bs-theme", dockTheme);
        }

        // Routing: one route between views, from the rail, the menu, or the app.
        let current = null;
        /** Whether the window is full screen, as the kit's main process last said. */
        let full = false;
        function showView(view) {
            if (!views.has(view) || view === current) return;
            current = view;
            shell.dataset.view = view;
            for (const item of items) {
                const active = item.dataset.view === view;
                item.classList.toggle("active", active);
                if (active) item.setAttribute("aria-current", "page");
                else item.removeAttribute("aria-current");
            }
            for (const [name, element] of views) element.classList.toggle("kit-view-hidden", name !== view);
            fitScreen();
            checkIfSeen();
            onViewChange?.(view);
        }

        /** Show Settings, at a tab if given; with focus, the selected tab takes it, for someone arriving by keyboard. */
        function showSettings(tab, { focus = false } = {}) {
            showView("settings");
            if (tab) settings.select(tab);
            if (focus) settings.select(settings.selected(), { focus: true });
        }

        for (const item of items) item.addEventListener("click", () => showView(item.dataset.view));
        showView(sections[0]?.view ?? "settings");
        bridge()?.onShowView(({ view, tab } = {}) => {
            if (view === "settings") showSettings(tab, { focus: true });
            else showView(view);
            // A view the menu asked for has no rail to leave it by in full screen.
            if (full) leaveFullScreen();
        });

        // Full screen: the kit's main process says when it starts and ends, whoever asked for it.
        /** What had the focus in a part full screen hides, to give it back. */
        let hidFocus = null;
        function showFullScreen(on) {
            if (on === full) return;
            full = on;
            if (on) {
                bar?.closeOpen();
                const active = document.activeElement;
                hidFocus = [rail, header, bar?.element].some((part) => part?.contains(active)) ? active : null;
            }
            frame.classList.toggle(FULL_SCREEN, on);
            fitScreen();
            if (!on && document.activeElement === document.body) hidFocus?.focus();
            onFullScreenChange?.(on);
        }

        /** Ask for full screen, or to leave it. The frame follows once the window has. */
        async function setFullScreen(on) {
            if (typeof on !== "boolean") throw new Error("kit.ui.mountShell(): setFullScreen() takes true or false.");
            await bridge()?.setFullScreen(on);
        }
        const leaveFullScreen = () => setFullScreen(false).catch(() => {});

        // Escape leaves, unless the app, a menu or a prompt has used it. On the window, so it's heard after they are.
        // Held down, it doesn't go on to leave after closing one of them.
        addEventListener("keydown", (event) => {
            if (full && event.key === "Escape" && !event.repeat && !event.defaultPrevented && !usedEscapes.has(event) && !modalOpen()) leaveFullScreen();
        });

        // Collapse: the labels hide visually, but stay each item's name; each item gets its label as a tooltip.
        function setCollapsed(collapsed) {
            rail.classList.toggle("collapsed", collapsed);
            collapse.setAttribute("aria-expanded", String(!collapsed));
            collapseLabel.textContent = collapsed ? "Expand" : "Collapse";
            for (const button of [...items, collapse]) {
                if (collapsed) button.title = button.querySelector(".nav-label").textContent;
                else button.removeAttribute("title");
            }
        }
        collapse.addEventListener("click", () => {
            const collapsed = !rail.classList.contains("collapsed");
            setCollapsed(collapsed);
            bridge()?.setSettings({ navCollapsed: collapsed }).catch(() => {});
        });

        const api = bridge();
        api?.onUpdateStatus((status) => showUpdate(status, { pushed: true }));
        // A stand-in bridge in an app's own tests may not have these.
        api?.onFullScreenChanged?.(showFullScreen);
        const ready = Promise.all([
            // The saved state is put in place at once, not animated.
            api?.getSettings().then((saved) => {
                rail.classList.add("nav-rail-instant");
                setCollapsed(saved.navCollapsed === true);
                requestAnimationFrame(() => requestAnimationFrame(() => rail.classList.remove("nav-rail-instant")));
                update.showSettings(saved);
            }),
            api?.getInfo().then((info) => {
                appName = info.name;
                update.showInfo(info);
                fillCredits(settings.pane("credits"), info, credits.logo);
            }),
            // A page loaded again in full screen starts in it.
            api?.isFullScreen?.().then(showFullScreen),
        ]).then(() => api?.getUpdateStatus()).then((status) => {
            if (status) showUpdate(status);
        });

        return {
            showView,
            showSettings,
            ready,
            setFullScreen,
            get fullScreen() {
                return full;
            },
            statusBar: bar?.api ?? null,
        };
    }

    // -- Progress ------------------------------------------------------------------

    /**
     * A progress bar: Bootstrap's .progress, in the accent. set(percent) moves
     * it (0 to 100); set(null) says the amount isn't known, and a 40% bar
     * slides across instead of sitting at 0%, which reads as a hang. Under
     * reduced motion, the unknown state is the whole bar, faded, and still.
     * set(percent, { paused: true }) is a paused piece of work: the bar keeps
     * its value and is still and faded, and an unknown one doesn't slide.
     * @param {{ label: string, thin?: boolean }} options
     *   label: its accessible name. thin: 4px, one item's, rather than the
     *   6px of a batch's.
     * @returns {{ element: HTMLElement, set(percent: number | null, options?: { paused?: boolean }): void }}
     */
    function progress({ label, thin = false } = {}) {
        if (typeof label !== "string" || label === "") throw new Error("kit.ui.progress(): label must name what it measures.");
        if (typeof thin !== "boolean") throw new Error("kit.ui.progress(): thin must be true or false.");
        const bar = el("div", { className: "progress-bar" });
        const element = el("div", {
            className: thin ? "progress kit-progress kit-progress-thin" : "progress kit-progress",
            attrs: { role: "progressbar", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": "100" },
        }, [bar]);
        function set(percent, { paused = false } = {}) {
            if (typeof paused !== "boolean") throw new Error("kit.ui.progress(): paused must be true or false.");
            if (percent !== null && !Number.isFinite(percent)) throw new Error("kit.ui.progress(): set() takes a percent, or null when it isn't known.");
            element.classList.toggle("kit-progress-paused", paused);
            if (percent === null) {
                element.classList.add("kit-progress-unknown");
                element.removeAttribute("aria-valuenow");
                bar.style.removeProperty("width");
                return;
            }
            const value = Math.round(Math.min(100, Math.max(0, percent)));
            element.classList.remove("kit-progress-unknown");
            element.setAttribute("aria-valuenow", String(value));
            bar.style.width = `${value}%`;
        }
        set(0);
        return { element, set };
    }

    // -- The action bar ------------------------------------------------------------

    /**
     * The bar under a section's list of work: a status line (what's happening,
     * and a detail on the right), the batch's progress, then Clear, and the
     * primary action and its abort sharing one place, so only one of them is
     * ever there (Convert while idle, Cancel while it runs). update() may
     * also change the primary action's words, as what it would run changes
     * ("Convert 3 Selected" with cards selected, "Convert" with none).
     * @param {{
     *   run: { label: string, onClick: () => void },
     *   abort: { label?: string, onClick: () => void },
     *   clear?: { label?: string, onClick: () => void },
     *   progressLabel?: string,
     *   size?: "sm",
     * }} options
     * @returns {{ element: HTMLElement, progress: ReturnType<typeof progress>, update(state: { summary?: string, detail?: string, percent?: number | null, running?: boolean, canRun?: boolean, canClear?: boolean, runLabel?: string }): void }}
     */
    function actionBar({ run, abort, clear, progressLabel = "Progress", size } = {}) {
        const fail = (message) => {
            throw new Error(`kit.ui.actionBar(): ${message}`);
        };
        const action = (value, name, fallback) => {
            if (value === undefined && fallback === undefined) return null;
            const { label = fallback, onClick } = value ?? {};
            if (typeof label !== "string" || label === "") fail(`${name}.label must be text.`);
            if (typeof onClick !== "function") fail(`${name}.onClick must be a function.`);
            return { label, onClick };
        };
        const runAction = action(run, "run");
        if (!runAction) fail("run is the primary action: { label, onClick }.");
        const abortAction = action(abort ?? {}, "abort", "Cancel");
        const clearAction = clear === undefined ? null : action(clear, "clear", "Clear All");
        if (size !== undefined && size !== "sm") fail('size must be "sm", or left out.');
        const sm = size === "sm" ? " btn-sm" : "";

        const summary = el("span", { className: "kit-action-summary" });
        const detail = el("span", { className: "kit-action-detail" });
        const bar = progress({ label: progressLabel });
        const button = (label, className, onClick) => {
            const b = el("button", { className: `btn${sm} ${className}`, text: label, attrs: { type: "button" } });
            b.addEventListener("click", onClick);
            return b;
        };
        const clearButton = clearAction && button(clearAction.label, "btn-outline-secondary", clearAction.onClick);
        const abortButton = button(abortAction.label, "btn-danger", abortAction.onClick);
        const runButton = button(runAction.label, "btn-primary", runAction.onClick);
        abortButton.hidden = true;
        runButton.disabled = true;
        const element = el("div", { className: "kit-action-bar" }, [
            el("div", { className: "kit-action-status" }, [
                // The line is a live region: it says what changed as it changes.
                el("div", { className: "kit-action-line", attrs: { role: "status" } }, [summary, detail]),
                bar.element,
            ]),
            el("div", { className: "kit-action-buttons" }, [clearButton, abortButton, runButton]),
        ]);

        function update({ summary: s, detail: d, percent, running, canRun, canClear, runLabel } = {}) {
            // Checked before anything changes, so a bad label leaves the bar as it was.
            if (runLabel !== undefined && (typeof runLabel !== "string" || runLabel === "")) fail("update()'s runLabel must be text.");
            // Each is its own tooltip: on a narrow window the line may cut it short.
            if (s !== undefined) summary.textContent = summary.title = s;
            if (d !== undefined) detail.textContent = detail.title = d;
            if (percent !== undefined) bar.set(percent);
            if (running !== undefined) {
                // The focus moves with the action, so a keyboard press of Convert can press Cancel next.
                const moveFocus = document.activeElement === (running ? runButton : abortButton);
                runButton.hidden = running;
                abortButton.hidden = !running;
                if (moveFocus) (running ? abortButton : runButton).focus();
            }
            if (canRun !== undefined) runButton.disabled = !canRun;
            if (canClear !== undefined && clearButton) clearButton.disabled = !canClear;
            if (runLabel !== undefined) runButton.textContent = runLabel;
        }
        return { element, progress: bar, update };
    }

    // -- Dropping files ------------------------------------------------------------

    /** Whether the page's guard against a stray drop is in place. */
    let dropGuarded = false;

    /**
     * Take files dropped onto an element: a section, usually, so anywhere in it
     * takes them. While files are dragged over it, it has the class drag-over,
     * from the first dragenter to the last dragleave, since both fire as the
     * pointer crosses onto each child (v1's highlight flickered). Each file's path comes from the
     * kit's bridge, one File at a time: a FileList can't cross the bridge, but
     * a File can. A drop anywhere else in the page opens nothing: without the
     * guard, the window would navigate to the file.
     *
     * With an icon and a label, it also builds the house drop zone for when
     * there's nothing there yet: a dashed box with the glyph, the label, "or"
     * and a button that browses instead (the whole box does, bar its button),
     * lit while files are over the area. The app puts it where it goes, and
     * hides it (hidden) once there are files. In a .kit-list-box, it takes the
     * box's place.
     * @param {HTMLElement} area
     * @param {{ onPaths: (paths: string[]) => void, icon?: string, label?: string, browseLabel?: string, onBrowse?: () => void }} options
     * @returns {{ zone: HTMLElement | null }}
     */
    function dropZone(area, { onPaths, icon: glyph, label, browseLabel = "Select Files", onBrowse } = {}) {
        const fail = (message) => {
            throw new Error(`kit.ui.dropZone(): ${message}`);
        };
        if (!(area instanceof Element)) fail("the area must be an element.");
        if (typeof onPaths !== "function") fail("onPaths must be a function.");
        const wantsZone = glyph !== undefined || label !== undefined || onBrowse !== undefined;
        if (wantsZone) {
            if (typeof glyph !== "string" || glyph === "") fail("icon must be a Material Icons Round glyph.");
            if (typeof label !== "string" || label === "") fail("label must be text, in Title Case.");
            if (typeof onBrowse !== "function") fail("onBrowse must be a function.");
            if (typeof browseLabel !== "string" || browseLabel === "") fail("browseLabel must be text.");
        }
        if (area.classList.contains("kit-drop-area")) fail("the area already takes drops.");

        if (!dropGuarded) {
            dropGuarded = true;
            document.addEventListener("dragover", (event) => event.preventDefault());
            document.addEventListener("drop", (event) => event.preventDefault());
        }

        area.classList.add("kit-drop-area");
        /** What the files are over, in the area. */
        let over = null;
        /**
         * They've left what they were over. The next element's dragenter comes
         * first and moves this to it, so it's only heard as they leave the
         * area. On the element itself, not the area: one taken out of the page
         * under the files is told, and nothing round it is.
         */
        const left = (event) => {
            // Not one passing through, from a child of it they were over before.
            if (event.target === over) light(null);
        };
        const light = (target) => {
            over?.removeEventListener("dragleave", left);
            over = target;
            over?.addEventListener("dragleave", left);
            area.classList.toggle("drag-over", over !== null);
        };
        const hasFiles = (event) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
        area.addEventListener("dragenter", (event) => {
            if (!hasFiles(event)) return;
            event.preventDefault();
            light(event.target);
        });
        area.addEventListener("drop", (event) => {
            event.preventDefault();
            light(null);
            // Read before anything is awaited: dataTransfer doesn't survive it.
            const paths = Array.from(event.dataTransfer?.files ?? [])
                .map((file) => bridge()?.getPathForFile(file))
                .filter((p) => typeof p === "string" && p !== "");
            if (paths.length > 0) onPaths(paths);
        });

        if (!wantsZone) return { zone: null };
        const browse = el("button", { className: "btn btn-sm btn-secondary", text: browseLabel, attrs: { type: "button" } });
        browse.addEventListener("click", () => onBrowse());
        const zone = el("div", { className: "kit-drop-zone" }, [
            icon(glyph, "kit-drop-icon"),
            el("p", { className: "kit-drop-label", text: label }),
            el("p", { className: "kit-drop-or", text: "or" }),
            browse,
        ]);
        // The whole box browses, bar its own button, which would open the picker twice.
        zone.addEventListener("click", (event) => {
            if (!event.target.closest("button")) onBrowse();
        });
        return { zone };
    }

    // -- Busy buttons --------------------------------------------------------------

    /**
     * A button doing what it says: disabled, with Bootstrap's small spinner
     * before a "[Doing it]…" label (Pause becomes "Pausing…"). The spinner is
     * sized to the button's text, so the button doesn't grow. restore() puts its
     * own label back, and the enabled state it had; it's safe to call twice.
     * @param {HTMLButtonElement} button
     * @param {string} label
     * @returns {() => void} restore
     */
    function busy(button, label) {
        const fail = (message) => {
            throw new Error(`kit.ui.busy(): ${message}`);
        };
        if (!(button instanceof HTMLButtonElement)) fail("the button must be a <button>.");
        if (typeof label !== "string" || label === "") fail('label must be text, such as "Pausing…".');
        if (button.classList.contains("kit-busy")) fail("the button is already busy.");
        const was = [...button.childNodes];
        const wasDisabled = button.disabled;
        button.replaceChildren(el("span", { className: "spinner-border spinner-border-sm", attrs: { "aria-hidden": "true" } }), label);
        button.disabled = true;
        button.classList.add("kit-busy");
        let restored = false;
        return () => {
            if (restored) return;
            restored = true;
            button.replaceChildren(...was);
            button.disabled = wasDisabled;
            button.classList.remove("kit-busy");
        };
    }

    // -- Cards ---------------------------------------------------------------------

    /** A status line's tones: what each colours its dot and its text. running pulses. */
    const CARD_TONES = ["ready", "running", "warning", "danger", "success", "muted"];

    /**
     * A status line on its own, as a card draws its own: a dot coloured by
     * its tone, then the text, cut off with an ellipsis, its whole text the
     * title unless title says more (what a colour means, say). It's a span,
     * so it can sit in a button, such as a bar item's. set() takes the whole
     * of it again, as a card's update() does.
     * @param {{ text: string, tone: string, title?: string }} options
     * @returns {{ element: HTMLElement, set(state: { text: string, tone: string, title?: string }): void }}
     */
    function statusLine(options) {
        const fail = (message) => {
            throw new Error(`kit.ui.statusLine(): ${message}`);
        };
        const check = (given, where) => {
            if (given === null || typeof given !== "object") fail(`${where} takes { text, tone, title }.`);
            const extra = Object.keys(given).find((key) => !["text", "tone", "title"].includes(key));
            if (extra !== undefined) fail(`${where} has no option "${extra}".`);
            const { text, tone, title = text } = given;
            if (typeof text !== "string") fail(`${where}: text must be text.`);
            if (!CARD_TONES.includes(tone)) fail(`${where}: tone must be one of ${CARD_TONES.join(", ")}.`);
            if (typeof title !== "string") fail(`${where}: title must be text, or left out.`);
            return { text, tone, title };
        };
        const first = check(options, "it");
        const textPart = el("span", { className: "kit-status-text" });
        const element = el("span", { className: "kit-card-status" }, [el("span", { className: "kit-status-dot" }), textPart]);
        function draw({ text, tone, title }) {
            element.className = `kit-card-status kit-tone-${tone}`;
            textPart.textContent = text;
            textPart.title = title;
        }
        draw(first);
        return { element, set: (state) => draw(check(state, "set()")) };
    }

    /** What a card's update() takes. */
    const CARD_STATE =["name", "meta", "settings", "status", "percent", "paused", "actions", "rows", "locked", "canRemove", "route"];

    /** The elements a click on a card belongs to rather than the card: a click on one of them doesn't pick it. */
    const CARD_CONTROLS = "button, input, select, textarea, a[href], label, summary, [contenteditable], [tabindex]";

    /**
     * Each card's parts a grid works with, kept out of the card's own API: a
     * grid sets who hears its picks, and draws it selected or not.
     * @type {WeakMap<object, { element: HTMLElement, ownPick: boolean, inGrid: boolean, setPick(fn: Function | null): void, setSelected(selected: boolean): void }>}
     */
    const cardParts = new WeakMap();

    /**
     * One piece of work in a list: a file to convert, a transfer. The app keeps
     * its state and draws it with update(), which takes the whole of it each
     * time: anything left out is drawn empty (or hidden), bar the name.
     *
     * The head: a selection box, the kind's glyph, the name, then Advanced
     * Options (with onConfigure) and Remove (with onRemove). Under it, in order:
     * the meta line, the settings line, the route (an uppercase label such as
     * "To", or "MP4 →", then the app's own control, or several side by side),
     * the status line with its
     * dot, the thin bar, the app's own rows, and the card's buttons. The
     * buttons are rebuilt only when their labels or variants change, so one
     * isn't swapped out from under the pointer as the card ticks; each calls
     * the onClick it was last given. locked disables Advanced Options, the
     * route's control and Remove, while its work is under way; canRemove,
     * which follows locked unless given, sets Remove apart (a queued upload
     * is locked, yet can be taken off the list). A click on the card, or its
     * box, calls onPick (not one on its controls); in a grid (cardGrid()),
     * the grid hears it instead.
     * @param {{
     *   icon: string,
     *   name: string,
     *   onConfigure?: () => void,
     *   onRemove?: () => void,
     *   route?: { label?: string, from?: string, control: HTMLElement | HTMLElement[] },
     *   onPick?: (event: MouseEvent, how: { box: boolean }) => void,
     * }} options
     * @returns {{ element: HTMLElement, update(state: {
     *   name?: string,
     *   meta?: string,
     *   settings?: string | { text: string, tone?: "warning" },
     *   status?: { text: string, tone: string },
     *   percent?: number | null,
     *   paused?: boolean,
     *   actions?: { label: string, variant?: string, onClick: (button: HTMLButtonElement) => void }[],
     *   rows?: HTMLElement[],
     *   locked?: boolean,
     *   canRemove?: boolean,
     *   route?: boolean,
     * }): void }}
     */
    function card(options = {}) {
        const fail = (message) => {
            throw new Error(`kit.ui.card(): ${message}`);
        };
        const unknown = (given, known, where) => {
            const extra = Object.keys(given).find((key) => !known.includes(key));
            if (extra !== undefined) fail(`${where} has no option "${extra}".`);
        };
        const text = (value) => typeof value === "string" && value !== "";
        if (options === null || typeof options !== "object") fail("options must be { icon, name, … }.");
        unknown(options, ["icon", "name", "onConfigure", "onRemove", "route", "onPick"], "it");
        const { icon: glyph, name, onConfigure, onRemove, route, onPick } = options;
        if (!text(glyph)) fail("icon must be a Material Icons Round glyph.");
        if (!text(name)) fail("name must be text.");
        for (const [key, value] of Object.entries({ onConfigure, onRemove, onPick })) {
            if (value !== undefined && typeof value !== "function") fail(`${key} must be a function, or left out.`);
        }
        if (route !== undefined) {
            if (route === null || typeof route !== "object") fail("route must be { label, control } or { from, control }.");
            unknown(route, ["label", "from", "control"], "route");
            if ((route.label === undefined) === (route.from === undefined)) fail("route takes a label (\"To\") or a from (\"MP4\"), not both.");
            if (!text(route.label ?? route.from)) fail(`route.${route.label !== undefined ? "label" : "from"} must be text.`);
            const given = [route.control].flat();
            if (given.length === 0 || !given.every((part) => part instanceof HTMLElement)) fail("route.control must be the app's element, or a list of them.");
        }

        const box = el("input", { className: "form-check-input kit-card-select", attrs: { type: "checkbox" } });
        const nameText = el("span", { className: "kit-card-name" });
        const configure = onConfigure && el("button", {
            className: "kit-card-configure",
            attrs: { type: "button", title: "Advanced Options", "aria-label": "Advanced Options" },
        }, [icon("tune")]);
        const remove = onRemove && el("button", { className: "kit-card-remove", attrs: { type: "button", title: "Remove" } }, [icon("close")]);
        configure?.addEventListener("click", () => onConfigure());
        remove?.addEventListener("click", () => onRemove());

        const meta = el("div", { className: "kit-card-meta" });
        const settings = el("div", { className: "kit-card-settings" });
        // One field is disabled itself. Several, or the app's own wrapper, sit in a fieldset, which disables every
        // control inside it and leaves alone what the app has disabled.
        const routeParts = route ? [route.control].flat() : [];
        const routeLock = route && !Array.isArray(route.control) && "disabled" in route.control
            ? route.control
            : el("fieldset", { className: "kit-card-controls", attrs: { role: "presentation" } }, routeParts);
        const routeLine = route && el("div", { className: "kit-card-route" }, [
            ...(route.label !== undefined
                ? [el("span", { className: "kit-card-route-label", text: route.label })]
                : [el("span", { className: "kit-card-from", text: route.from }), icon("arrow_forward", "kit-card-arrow")]),
            routeLock,
        ]);
        const status = statusLine({ text: "", tone: "muted" });
        const bar = progress({ label: name, thin: true });
        bar.element.classList.add("kit-card-progress");
        const rowSlot = el("div", { className: "kit-card-rows" });
        const actionSlot = el("div", { className: "kit-card-actions" });

        const element = el("div", { className: "kit-card", attrs: { role: "group" } }, [
            el("div", { className: "kit-card-head" }, [box, icon(glyph, "kit-card-icon"), nameText, configure, remove]),
            meta,
            settings,
            routeLine,
            status.element,
            bar.element,
            rowSlot,
            actionSlot,
        ]);

        // Who hears a pick: the app's onPick, or the grid the card is in.
        let picker = null;
        function setPick(fn) {
            picker = fn;
            element.classList.toggle("kit-card-pickable", picker !== null);
        }
        const onControl = (event) => {
            const control = event.target.closest(CARD_CONTROLS);
            return control !== null && element.contains(control) && control !== element;
        };
        box.addEventListener("click", (event) => picker?.(event, { box: true }));
        element.addEventListener("click", (event) => {
            if (picker && !onControl(event)) picker(event, { box: false });
        });
        // Shift picks a range: it doesn't also select the text between.
        element.addEventListener("mousedown", (event) => {
            if (picker && event.shiftKey && !onControl(event)) event.preventDefault();
        });
        setPick(onPick ?? null);

        let current = name;
        function rename(value) {
            current = value;
            nameText.textContent = value;
            nameText.title = value;
            element.setAttribute("aria-label", value);
            box.setAttribute("aria-label", `Select ${value}`);
            remove?.setAttribute("aria-label", `Remove ${value}`);
            bar.element.setAttribute("aria-label", value);
        }

        /** The buttons drawn now, with what each was last asked to do. */
        let drawn = { key: null, handlers: [] };
        function drawActions(actions) {
            const key = actions.map(({ label, variant }) => `${variant}\u0000${label}`).join("\u0001");
            if (key !== drawn.key) {
                const handlers = [];
                actionSlot.replaceChildren(...actions.map(({ label, variant }, i) => {
                    const b = el("button", { className: `btn btn-sm btn-${variant}`, text: label, attrs: { type: "button" } });
                    b.addEventListener("click", () => handlers[i](b));
                    return b;
                }));
                drawn = { key, handlers };
            }
            actions.forEach(({ onClick, disabled }, i) => {
                drawn.handlers[i] = onClick;
                // A busy button stays as kit.ui.busy() has it until it's restored.
                const b = actionSlot.children[i];
                if (!b.classList.contains("kit-busy")) b.disabled = disabled;
            });
            actionSlot.hidden = actions.length === 0;
        }

        function update(state = {}) {
            if (state === null || typeof state !== "object") fail("update() takes the card's state, { status, … }.");
            unknown(state, CARD_STATE, "update()");
            const {
                name: renamed, meta: metaText, settings: settingsLine, status: statusOf, percent, paused = false,
                actions = [], rows = [], locked = false, canRemove = !locked, route: showRoute = true,
            } = state;
            // Everything is checked before anything is drawn, so a mistake leaves the card as it was.
            if (renamed !== undefined && !text(renamed)) fail("update(): name must be text.");
            if (metaText !== undefined && typeof metaText !== "string") fail("update(): meta must be text.");
            const settingsOf = typeof settingsLine === "string" ? { text: settingsLine } : settingsLine;
            if (settingsOf !== undefined && (settingsOf === null || typeof settingsOf !== "object" || typeof settingsOf.text !== "string"
                || (settingsOf.tone !== undefined && settingsOf.tone !== "warning"))) {
                fail('update(): settings must be text, or { text, tone: "warning" }.');
            }
            if (statusOf !== undefined && (statusOf === null || typeof statusOf !== "object" || typeof statusOf.text !== "string" || !CARD_TONES.includes(statusOf.tone))) {
                fail(`update(): status must be { text, tone }, the tone one of ${CARD_TONES.join(", ")}.`);
            }
            if (percent !== undefined && percent !== null && !Number.isFinite(percent)) fail("update(): percent must be a number, or null when it isn't known.");
            if (typeof paused !== "boolean") fail("update(): paused must be true or false.");
            if (!Array.isArray(actions)) fail("update(): actions must be a list of { label, variant, onClick }.");
            const buttons = actions.map((action) => {
                const { label, variant = "outline-secondary", onClick, disabled = false } = action ?? {};
                if (!text(label)) fail("update(): each action's label must be text.");
                if (typeof disabled !== "boolean") fail("update(): an action's disabled must be true or false.");
                if (!BUTTON_VARIANTS.includes(variant)) fail(`update(): an action's variant must be one of ${BUTTON_VARIANTS.join(", ")}.`);
                if (typeof onClick !== "function") fail("update(): each action's onClick must be a function.");
                return { label, variant, onClick, disabled };
            });
            if (!Array.isArray(rows) || !rows.every((row) => row instanceof HTMLElement)) fail("update(): rows must be a list of the app's elements.");
            if (typeof locked !== "boolean") fail("update(): locked must be true or false.");
            if (typeof canRemove !== "boolean") fail("update(): canRemove must be true or false.");
            if (typeof showRoute !== "boolean") fail("update(): route must be true or false: whether the route shows.");

            if (renamed !== undefined && renamed !== current) rename(renamed);
            meta.hidden = metaText === undefined;
            meta.textContent = metaText ?? "";
            meta.title = metaText ?? "";
            settings.hidden = !settingsOf?.text;
            settings.textContent = settingsOf?.text ?? "";
            settings.title = settingsOf?.text ?? "";
            settings.classList.toggle("kit-card-settings-warning", settingsOf?.tone === "warning");
            if (routeLine) routeLine.hidden = !showRoute;
            status.element.hidden = statusOf === undefined;
            status.set({ text: statusOf?.text ?? "", tone: statusOf?.tone ?? "muted" });
            bar.element.hidden = percent === undefined;
            if (percent !== undefined) bar.set(percent, { paused });
            // The app's rows, put back only when they're other elements, so one being typed in or selected keeps it.
            const same = rows.length === rowSlot.children.length && rows.every((row, i) => rowSlot.children[i] === row);
            if (!same) rowSlot.replaceChildren(...rows);
            rowSlot.hidden = rows.length === 0;
            drawActions(buttons);
            if (configure) configure.disabled = locked;
            if (remove) remove.disabled = !canRemove;
            routeLock.disabled = locked;
        }

        rename(name);
        update();
        const made = { element, update };
        cardParts.set(made, {
            element,
            ownPick: onPick !== undefined,
            inGrid: false,
            setPick,
            setSelected(selected) {
                element.classList.toggle("selected", selected);
                box.checked = selected;
            },
        });
        return made;
    }

    // -- The card grid -------------------------------------------------------------

    /**
     * The selection a click leaves, by File Converter's rules: a plain click
     * selects the one clicked, or keeps a multi-selection it's inside (so a
     * group can be acted on without collapsing to one first); Ctrl (Cmd on a
     * Mac) toggles it; Shift selects the range from the anchor, the last item
     * clicked without Shift, and Ctrl+Shift adds that range to what's
     * selected. A Shift click with no anchor in the list is a plain click.
     * The items are anything (a grid's are its cards), in their order on screen.
     * @template T
     * @param {T[]} items
     * @param {Set<T>} current
     * @param {T} clicked
     * @param {{ ctrl?: boolean, shift?: boolean }} [modifiers]
     * @param {T | null} [anchor]
     * @returns {{ selection: Set<T>, anchor: T | null }}
     */
    function resolveSelection(items, current, clicked, { ctrl = false, shift = false } = {}, anchor = null) {
        if (shift && anchor !== null && items.includes(anchor) && items.includes(clicked)) {
            const from = items.indexOf(anchor);
            const to = items.indexOf(clicked);
            const next = ctrl ? new Set(current) : new Set();
            for (const item of items.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(item);
            return { selection: next, anchor };
        }
        if (ctrl) {
            const next = new Set(current);
            if (next.has(clicked)) next.delete(clicked);
            else next.add(clicked);
            return { selection: next, anchor: clicked };
        }
        if (current.size > 1 && current.has(clicked)) return { selection: new Set(current), anchor: clicked };
        return { selection: new Set([clicked]), anchor: clicked };
    }

    /** The selection without the items no longer in the list, so a removal can't strand one. */
    function pruneSelection(selection, items) {
        const kept = new Set(items);
        return new Set([...selection].filter((item) => kept.has(item)));
    }

    /**
     * Each grid's hooks for its bulk bar, kept out of the grid's own API.
     * @type {WeakMap<object, { listen(fn: () => void): void, barred: boolean }>}
     */
    const gridParts = new WeakMap();

    /**
     * The cards of a list, side by side (as many columns of at least 272px as
     * fit), in the order they're added, and which of them are selected. The
     * grid hears each card's picks and selects by resolveSelection()'s rules;
     * a card's box toggles just its card, and a click on the grid's empty
     * space clears it. Ctrl+A selects every card and Escape clears, through
     * kit.keys.onKey() (never while typing, under a modal, or in another
     * view). Delete is the app's: only it knows when a card can go.
     * onSelect is told each time the selection changes, however it changed.
     * @param {HTMLElement} container - the app's element the cards go in
     * @param {{ view?: string, onSelect?: (selection: object[]) => void }} [options]
     * @returns {{ add(card: object): void, remove(card: object): void, readonly cards: object[], readonly selection: object[],
     *             select(cards: object | object[]): void, selectAll(): void, clear(): void }}
     */
    function cardGrid(container, options = {}) {
        const fail = (message) => {
            throw new Error(`kit.ui.cardGrid(): ${message}`);
        };
        if (!(container instanceof HTMLElement)) fail("the container must be the app's element.");
        if (container.classList.contains("kit-card-grid")) fail("the container is a grid already.");
        if (options === null || typeof options !== "object") fail("options must be { view, onSelect }.");
        const extra = Object.keys(options).find((key) => !["view", "onSelect"].includes(key));
        if (extra !== undefined) fail(`it has no option "${extra}".`);
        const { view, onSelect } = options;
        if (view !== undefined && (typeof view !== "string" || !VIEW_NAME.test(view))) fail("view must be the shell's name for the view, or left out.");
        if (onSelect !== undefined && typeof onSelect !== "function") fail("onSelect must be a function, or left out.");
        container.classList.add("kit-card-grid");

        let cards = [];
        let selected = new Set();
        let anchor = null;
        const listeners = [];

        const selection = () => cards.filter((card) => selected.has(card));

        /** Draw the selection on the cards, tell the bar, and tell the app if it changed. */
        function settle(next, nextAnchor) {
            const changed = next.size !== selected.size || [...next].some((card) => !selected.has(card));
            selected = next;
            anchor = nextAnchor;
            for (const card of cards) cardParts.get(card).setSelected(selected.has(card));
            for (const listen of listeners) listen();
            if (changed) onSelect?.(selection());
        }

        const pick = (card) => (event, { box }) => {
            // The box toggles just its card, whatever is held down.
            const modifiers = box ? { ctrl: true } : { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey };
            const next = resolveSelection(cards, selected, card, modifiers, anchor);
            settle(next.selection, next.anchor);
        };

        const ours = (card, where) => {
            if (!cards.includes(card)) fail(`${where} takes a card in this grid.`);
        };

        function add(card) {
            const parts = cardParts.get(card);
            if (!parts) fail("add() takes a card from kit.ui.card().");
            if (parts.inGrid) fail("add(): the card is in a grid already.");
            if (parts.ownPick) fail("add(): the card has its own onPick; in a grid, the grid picks it.");
            parts.inGrid = true;
            cards.push(card);
            container.append(parts.element);
            parts.setPick(pick(card));
            settle(selected, anchor);
        }

        function remove(card) {
            ours(card, "remove()");
            const parts = cardParts.get(card);
            parts.inGrid = false;
            cards = cards.filter((c) => c !== card);
            parts.element.remove();
            parts.setPick(null);
            parts.setSelected(false);
            settle(pruneSelection(selected, cards), anchor === card ? null : anchor);
        }

        function select(given) {
            const list = Array.isArray(given) ? given : [given];
            for (const card of list) ours(card, "select()");
            settle(new Set(list), cards.find((card) => list.includes(card)) ?? null);
        }
        const selectAll = () => settle(new Set(cards), cards[0] ?? null);
        const clear = () => settle(new Set(), null);

        // The grid's empty space, between and after the cards.
        container.addEventListener("click", (event) => {
            if (event.target === container) clear();
        });
        onKey((event) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
                event.preventDefault();
                selectAll();
            } else if (event.key === "Escape") {
                if (selected.size > 0) usedEscapes.add(event);
                clear();
            }
        }, { view });

        const grid = {
            add,
            remove,
            get cards() {
                return [...cards];
            },
            get selection() {
                return selection();
            },
            select,
            selectAll,
            clear,
        };
        gridParts.set(grid, { listen: (fn) => listeners.push(fn), barred: false });
        return grid;
    }

    // The rules themselves, for a list that isn't cards.
    cardGrid.resolveSelection = resolveSelection;
    cardGrid.pruneSelection = pruneSelection;

    // -- The bulk bar --------------------------------------------------------------

    /** A number for each bar, for its note's id. */
    let bulkBars = 0;

    /**
     * The bar over a grid that acts on its selection, or on every card when
     * none is selected (the scope): the select-all box (ticked when all are,
     * a bar across it when some are), "Select all" or "3 selected", then the
     * target (the app's select, labelled "Convert all to" or "Convert
     * selected to", with the note from note(scope) beside it), then the app's
     * actions, each shown always or only with a selection, and Deselect. It
     * shows while the grid has cards. refresh() draws it again, for a note or
     * an enabled() that has changed with the app's own state.
     * @param {object} grid - from kit.ui.cardGrid()
     * @param {{
     *   noun: string | { one: string, many?: string },
     *   target?: { verb: string, control: HTMLSelectElement, note?: (scope: object[], how: { all: boolean }) => string },
     *   actions?: { label: string, variant?: string, selection?: boolean, enabled?: (scope: object[]) => boolean, onClick: (scope: object[]) => void }[],
     * }} options
     * @returns {{ element: HTMLElement, refresh(): void }}
     */
    function bulkBar(grid, options = {}) {
        const fail = (message) => {
            throw new Error(`kit.ui.bulkBar(): ${message}`);
        };
        const text = (value) => typeof value === "string" && value !== "";
        const unknown = (given, known, where) => {
            const extra = Object.keys(given).find((key) => !known.includes(key));
            if (extra !== undefined) fail(`${where} has no option "${extra}".`);
        };
        const hooks = gridParts.get(grid);
        if (!hooks) fail("the grid must be one from kit.ui.cardGrid().");
        if (hooks.barred) fail("the grid has a bulk bar already.");
        if (options === null || typeof options !== "object") fail("options must be { noun, target, actions }.");
        unknown(options, ["noun", "target", "actions"], "it");
        const { noun, target, actions = [] } = options;
        const words = typeof noun === "string" ? { one: noun } : noun;
        if (!words || typeof words !== "object" || !text(words.one) || (words.many !== undefined && !text(words.many))) {
            fail('noun must be what a card is, such as "file", or { one, many }.');
        }
        if (target !== undefined) {
            if (target === null || typeof target !== "object") fail("target must be { verb, control, note }.");
            unknown(target, ["verb", "control", "note"], "target");
            if (!text(target.verb)) fail('target.verb must be text, such as "Convert".');
            if (!(target.control instanceof HTMLSelectElement)) fail("target.control must be the app's <select>.");
            if (target.note !== undefined && typeof target.note !== "function") fail("target.note must be a function, or left out.");
        }
        if (!Array.isArray(actions)) fail("actions must be a list of { label, variant, selection, onClick }.");
        const buttons = actions.map((action, i) => {
            if (action === null || typeof action !== "object") fail(`actions[${i}] must be { label, variant, selection, onClick }.`);
            unknown(action, ["label", "variant", "selection", "enabled", "onClick"], `actions[${i}]`);
            const { label, variant = "outline-secondary", selection = false, enabled, onClick } = action;
            if (!text(label)) fail(`actions[${i}].label must be text.`);
            if (!BUTTON_VARIANTS.includes(variant)) fail(`actions[${i}].variant must be one of ${BUTTON_VARIANTS.join(", ")}.`);
            if (typeof selection !== "boolean") fail(`actions[${i}].selection must be true or false: whether it shows only with a selection.`);
            if (enabled !== undefined && typeof enabled !== "function") fail(`actions[${i}].enabled must be a function, or left out.`);
            if (typeof onClick !== "function") fail(`actions[${i}].onClick must be a function.`);
            return { label, variant, selection, enabled, onClick };
        });
        hooks.barred = true;

        const scope = () => (grid.selection.length > 0 ? grid.selection : grid.cards);
        const all = el("input", {
            className: "form-check-input kit-bulk-select",
            attrs: { type: "checkbox", title: "Select all", "aria-label": `Select all ${plural(2, words.one, words.many)}` },
        });
        // What's selected, said as it changes: Ctrl+A and Escape show nothing else.
        const count = el("span", { className: "kit-bulk-count", attrs: { role: "status" } });
        const shown = [
            ...buttons.map(({ label, variant, selection, enabled, onClick }) => {
                const button = el("button", { className: `btn btn-sm btn-${variant}`, text: label, attrs: { type: "button" } });
                button.addEventListener("click", () => onClick(scope()));
                return { button, selection, enabled };
            }),
            { button: el("button", { className: "btn btn-sm btn-outline-secondary", text: "Deselect", attrs: { type: "button" } }), selection: true },
        ];
        shown[shown.length - 1].button.addEventListener("click", () => grid.clear());
        const label = target && el("label", { className: "kit-bulk-label" });
        const note = target && el("span", { className: "kit-bulk-note", attrs: { id: `kit-bulk-note-${++bulkBars}` } });
        if (target) {
            const { control } = target;
            if (!control.id) control.id = `kit-bulk-target-${bulkBars}`;
            label.htmlFor = control.id;
            control.classList.add("kit-bulk-target");
            control.setAttribute("aria-describedby", note.id);
        }
        const sep = target && el("span", { className: "kit-bulk-sep", attrs: { "aria-hidden": "true" } });
        const element = el("div", { className: "kit-bulk-bar" }, [
            all,
            count,
            sep,
            label,
            target?.control,
            note,
            // Pushes the actions right on one line, and stays behind when they wrap, so they start at the left.
            el("span", { className: "kit-bulk-space", attrs: { "aria-hidden": "true" } }),
            el("div", { className: "kit-bulk-actions" }, shown.map(({ button }) => button)),
        ]);

        function refresh() {
            const total = grid.cards.length;
            const n = grid.selection.length;
            const everything = n === 0;
            element.hidden = total === 0;
            count.textContent = everything ? "Select all" : `${groupDigits(n)} selected`;
            all.checked = n > 0 && n === total;
            all.indeterminate = n > 0 && n < total;
            if (target) {
                // A picker with nothing to pick (nowhere added yet) isn't shown at all.
                const empty = target.control.options.length === 0;
                sep.hidden = empty;
                label.hidden = empty;
                target.control.hidden = empty;
                label.textContent = `${target.verb} ${everything ? "all" : "selected"} to`;
                const said = empty ? "" : target.note?.(scope(), { all: everything }) ?? "";
                if (typeof said !== "string") fail("target.note() must return text.");
                note.textContent = said;
                note.hidden = said === "";
            }
            // A button that goes while it has the focus hands it to the box, not to the page.
            let lost = false;
            for (const { button, selection, enabled } of shown) {
                const hide = selection && everything;
                if (hide && document.activeElement === button) lost = true;
                button.hidden = hide;
                button.disabled = enabled ? !enabled(scope()) : false;
            }
            if (lost) all.focus();
        }

        all.addEventListener("change", () => {
            if (all.checked) grid.selectAll();
            else grid.clear();
        });
        hooks.listen(refresh);
        refresh();
        return { element, refresh };
    }

    // -- The switch ------------------------------------------------------------------

    /** What a field or a switch is when the things it sets differ. */
    const MIXED = "mixed";

    /** How a help line mustn't start: it says what the state it's in does, not which state that is. */
    const STATE_PREFIX = /^\s*(on|off|mixed)\s*:/i;

    /**
     * A setting that's on or off (Download updates automatically): Bootstrap's
     * switch, named by its label, with one help line under it that says what
     * the state it's in does, from help.on or help.off, changing as it's
     * flipped. The help line describes the switch (aria-describedby).
     * onChange(checked) is called when a person flips it (on change); set()
     * flips it, and its help, without calling it. The app disables it through
     * input.disabled.
     *
     * One switch for several things can be "mixed" where they differ: a dash in
     * place of its knob, and help.mixed under it. The first press turns it on,
     * the dash opening into the knob, and it's an ordinary switch from then. A
     * switch is only ever on or off to a screen reader, so while it's mixed it's
     * a checkbox, which can be.
     * @param {{
     *   id: string,
     *   label: string,
     *   checked?: boolean | "mixed",
     *   help: { on: string, off: string, mixed?: string },
     *   onChange?: (checked: boolean) => void,
     * }} options
     * @returns {{ element: HTMLElement, input: HTMLInputElement, readonly checked: boolean | "mixed", set(checked: boolean | "mixed"): void }}
     */
    function switchField(options = {}) {
        const fail = (message) => {
            throw new Error(`kit.ui.switchField(): ${message}`);
        };
        const text = (value) => typeof value === "string" && value !== "";
        if (options === null || typeof options !== "object") fail("options must be { id, label, checked, help: { on, off }, onChange }.");
        const known = ["id", "label", "checked", "help", "onChange"];
        const extra = Object.keys(options).find((key) => !known.includes(key));
        if (extra !== undefined) fail(`it has no option "${extra}".`);
        const { id, label, checked = false, help, onChange } = options;
        if (!text(id) || /\s/.test(id)) fail("id must be the switch's id, with no spaces.");
        if (!text(label)) fail("label must be text.");
        if (typeof checked !== "boolean" && checked !== MIXED) fail('checked must be true, false or "mixed".');
        if (help === null || typeof help !== "object" || Object.keys(help).some((key) => !["on", "off", MIXED].includes(key))) {
            fail("help must be { on, off }, and mixed if it can be. Each says what the switch does in that state.");
        }
        for (const key of ["on", "off", ...(Object.hasOwn(help, MIXED) ? [MIXED] : [])]) {
            if (!text(help[key])) fail(`help.${key} must be text that says what the switch does when it's ${key}.`);
            if (STATE_PREFIX.test(help[key])) fail(`help.${key} says what it does, without "On:" or "Off:".`);
        }
        if (onChange !== undefined && typeof onChange !== "function") fail("onChange must be a function, or left out.");

        const input = el("input", { className: "form-check-input", attrs: { type: "checkbox", role: "switch", id, "aria-describedby": `${id}-help` } });
        const helpLine = el("div", { className: "form-text", attrs: { id: `${id}-help` } });
        const element = el("div", { className: "kit-switch-field" }, [
            el("div", { className: "form-check form-switch mb-0" }, [input, el("label", { className: "form-check-label", text: label, attrs: { for: id } })]),
            helpLine,
        ]);
        const state = () => (input.indeterminate ? MIXED : input.checked);
        /** Its help line, and what it is to a screen reader, for the state it's in. */
        const show = () => {
            const mixed = state() === MIXED;
            helpLine.textContent = mixed ? help.mixed : input.checked ? help.on : help.off;
            if (mixed) input.removeAttribute("role");
            else input.setAttribute("role", "switch");
        };

        // Its knob comes from the dash once: on the press that ends mixed.
        const fromMixed = (on) => input.classList.toggle("kit-from-mixed", on);
        input.addEventListener("transitionend", (event) => {
            if (event.pseudoElement === "::before" && event.propertyName === "transform") fromMixed(false);
        });
        input.addEventListener("change", () => {
            // The browser has ended mixed by now, but the role still says it was.
            fromMixed(input.getAttribute("role") !== "switch");
            show();
            onChange?.(input.checked);
        });

        function set(value) {
            if (typeof value !== "boolean" && value !== MIXED) fail('set() takes true, false or "mixed".');
            if (value === MIXED && !Object.hasOwn(help, MIXED)) fail("help.mixed must be text that says what the switch does when it's mixed.");
            fromMixed(false);
            input.indeterminate = value === MIXED;
            // Unchecked while it's mixed, so the first press turns it on.
            input.checked = value === true;
            show();
        }
        set(checked);
        return {
            element,
            input,
            get checked() {
                return state();
            },
            set,
        };
    }

    // -- A mixed field ---------------------------------------------------------------

    /** What a field says where the things it sets differ. */
    const MIXED_TEXT = "(Mixed)";

    /** The inputs someone types in, which can have a placeholder. */
    const TYPED_INPUTS = ["text", "number", "search", "email", "url", "tel"];

    /** Each control's mixed field, so one made again, each time a form opens say, is the same one. */
    const mixedFields = new WeakMap();

    /**
     * One field for several things, which says "(Mixed)" where they differ, and
     * knows whether the person left it so: the app then changes only what they
     * changed. The app makes the control: a select, a text box or a number box.
     *
     * A select has "(Mixed)" chosen, which can't be chosen again. A box is empty
     * with "(Mixed)" as its placeholder. mixed is true until something is chosen
     * or typed. A number box emptied again is "(Mixed)" again, since nothing isn't
     * a number. A text box emptied again is an empty text, and says so.
     *
     * Called again on the same control, it gives the same field, set to mixed.
     * @param {HTMLSelectElement | HTMLInputElement | HTMLTextAreaElement} control
     * @param {{ mixed?: boolean }} [options]
     * @returns {{ control: HTMLElement, readonly mixed: boolean, set(mixed: boolean): void }}
     */
    function mixedField(control, options = {}) {
        const fail = (message) => {
            throw new Error(`kit.ui.mixedField(): ${message}`);
        };
        const select = control instanceof HTMLSelectElement;
        const typed = control instanceof HTMLTextAreaElement || (control instanceof HTMLInputElement && TYPED_INPUTS.includes(control.type));
        if ((!select && !typed) || (select && control.multiple)) fail("control must be a select, a text box or a number box.");
        if (options === null || typeof options !== "object") fail("options must be { mixed }.");
        const extra = Object.keys(options).find((key) => key !== "mixed");
        if (extra !== undefined) fail(`it has no option "${extra}".`);
        const { mixed = true } = options;
        if (typeof mixed !== "boolean") fail("mixed must be true or false.");
        const made = mixedFields.get(control);
        if (made) {
            made.set(mixed);
            return made;
        }

        // Hidden, so it's never in the list, only shown as chosen.
        const option = select ? el("option", { text: MIXED_TEXT, attrs: { value: "", hidden: "" } }) : null;
        let placeholder = "";   // the app's own, while "(Mixed)" is in its place
        let on = false;

        const isMixed = () => {
            if (select) return control.contains(option) && option.selected;
            // Text that isn't a number has no value either, but isn't nothing.
            return on && control.value === "" && !control.validity.badInput;
        };
        function set(value) {
            if (typeof value !== "boolean") fail("set() takes true or false.");
            on = value;
            if (select) {
                option.remove();
                if (!value) return;
                // First, or after the app's own empty option (None): setting the select to "" chooses the
                // first empty one, which has to be the app's.
                const empty = [...control.options].find((one) => one.value === "");
                if (empty) (empty.closest("optgroup") ?? empty).after(option);
                else control.prepend(option);
                option.selected = true;
                return;
            }
            if (value) {
                control.value = "";
                if (control.placeholder !== MIXED_TEXT) placeholder = control.placeholder;
                control.placeholder = MIXED_TEXT;
            } else if (control.placeholder === MIXED_TEXT) control.placeholder = placeholder;
        }
        // Changed by the person: a select's and a text box's "(Mixed)" is over.
        control.addEventListener(select ? "change" : "input", () => {
            if (on && control.type !== "number" && !(select && isMixed())) set(false);
        });
        if (mixed) set(true);
        const field = {
            control,
            get mixed() {
                return isMixed();
            },
            set,
        };
        mixedFields.set(control, field);
        return field;
    }

    // -- The settings card -----------------------------------------------------------

    /** How many settings cards there are, so each body has an id of its own. */
    let settingsCards = 0;

    /**
     * One thing's settings, a server's say, in a card opened and closed by its
     * header bar: the glyph, the title, a badge ("Default"), the app's own
     * controls, then the chevron. Under it the summary, always there, then the
     * body, which slides open and closed, then the footer's buttons, always there.
     *
     * The chevron is the button: named by the title, with aria-expanded, and a
     * ring round the whole header when it's focused by keyboard. A click
     * anywhere on the header does the same, bar one on a control the app put
     * there, or one that ends a selection of the title, which can be copied.
     * @param {{
     *   icon: string,
     *   title: string,
     *   badge?: string,
     *   controls?: HTMLElement | HTMLElement[],
     *   summary?: HTMLElement | HTMLElement[],
     *   body: HTMLElement | HTMLElement[],
     *   footer?: HTMLElement | HTMLElement[],
     *   open?: boolean,
     *   onToggle?: (open: boolean) => void,
     * }} options
     * @returns {{ element: HTMLElement, readonly opened: boolean, open(): void, close(): void, set(state: { icon?: string, title?: string, badge?: string }): void }}
     */
    function settingsCard(options = {}) {
        const fail = (message) => {
            throw new Error(`kit.ui.settingsCard(): ${message}`);
        };
        const text = (value) => typeof value === "string" && value !== "";
        const known = (given, keys, where) => {
            const extra = Object.keys(given).find((key) => !keys.includes(key));
            if (extra !== undefined) fail(`${where} has no option "${extra}".`);
        };
        const checkHead = ({ icon: glyph, title, badge }, where = "") => {
            if (glyph !== undefined && !text(glyph)) fail(`${where}icon must be a Material Icons Round glyph.`);
            if (title !== undefined && !text(title)) fail(`${where}title must be text.`);
            if (badge !== undefined && typeof badge !== "string") fail(`${where}badge must be text, or "" for none.`);
        };
        if (options === null || typeof options !== "object") fail("options must be { icon, title, body, … }.");
        known(options, ["icon", "title", "badge", "controls", "summary", "body", "footer", "open", "onToggle"], "it");
        const { icon: glyph = "", title = "", badge = "", open = false, onToggle } = options;
        checkHead({ icon: glyph, title, badge });
        const parts = {};
        for (const key of ["controls", "summary", "body", "footer"]) {
            parts[key] = options[key] === undefined ? [] : [options[key]].flat();
            if (!parts[key].every((part) => part instanceof HTMLElement)) fail(`${key} must be the app's element, or a list of them.`);
        }
        if (parts.body.length === 0) fail("body must be the app's element, or a list of them.");
        if (typeof open !== "boolean") fail("open must be true or false.");
        if (onToggle !== undefined && typeof onToggle !== "function") fail("onToggle must be a function, or left out.");

        const id = `kit-settings-card-${++settingsCards}`;
        const glyphPart = icon(glyph, "kit-settings-card-icon");
        const titlePart = el("span", { className: "kit-settings-card-title" });
        const badgePart = el("span", { className: "kit-settings-card-badge" });
        const toggle = el("button", { className: "kit-settings-card-toggle", attrs: { type: "button", "aria-controls": id } }, [icon("expand_more")]);
        const head = el("div", { className: "kit-settings-card-head" }, [glyphPart, titlePart, badgePart, ...parts.controls, toggle]);
        const slot = (name) => parts[name].length > 0 && el("div", { className: `kit-settings-card-${name}` }, parts[name]);
        const body = slot("body");
        body.id = id;
        // Two wrappers, so the body can slide: the one that grows, and the one that cuts off what doesn't fit yet.
        const slide = el("div", { className: "kit-settings-card-slide" }, [el("div", { className: "kit-settings-card-clip" }, [body])]);
        const element = el("div", { className: "kit-settings-card", attrs: { role: "group" } }, [head, slot("summary"), slide, slot("footer")]);

        let opened;
        function show(value) {
            opened = value;
            element.classList.toggle("open", opened);
            // The CSS hides it once it has slid shut; until then, nothing in it can be pressed or focused.
            body.inert = !opened;
            toggle.setAttribute("aria-expanded", String(opened));
            toggle.title = opened ? "Hide Settings" : "Show Settings";
        }
        // A field focused as the card opens is brought into view once there's room to scroll to it.
        slide.addEventListener("transitionend", ({ target, propertyName }) => {
            if (target !== slide || propertyName !== "grid-template-rows" || !opened) return;
            if (body.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: "nearest" });
        });

        /** What's selected, to tell a click that ends a selection from one with an old selection about. */
        const selected = () => {
            const { anchorNode, anchorOffset, focusNode, focusOffset, isCollapsed } = getSelection();
            return { parts: [anchorNode, anchorOffset, focusNode, focusOffset], inHead: !isCollapsed && (head.contains(anchorNode) || head.contains(focusNode)) };
        };
        let before = null;
        head.addEventListener("pointerdown", () => {
            before = selected();
        });
        head.addEventListener("click", (event) => {
            const control = event.target.closest(CARD_CONTROLS);
            if (control !== toggle && control !== null && head.contains(control)) return;
            if (control !== toggle && before) {
                const now = selected();
                if (now.inHead && now.parts.some((part, i) => part !== before.parts[i])) return;
            }
            show(!opened);
            onToggle?.(opened);
        });

        function set(state) {
            if (state === null || typeof state !== "object") fail("set() takes { icon, title, badge }.");
            known(state, ["icon", "title", "badge"], "set()");
            checkHead(state, "set(): ");
            if (state.icon !== undefined) glyphPart.textContent = state.icon;
            if (state.title !== undefined) {
                titlePart.textContent = state.title;
                titlePart.title = state.title;
                element.setAttribute("aria-label", state.title);
                toggle.setAttribute("aria-label", state.title);
            }
            if (state.badge !== undefined) {
                badgePart.textContent = state.badge;
                badgePart.hidden = state.badge === "";
            }
        }
        set({ icon: glyph, title, badge });
        show(open);

        return {
            element,
            get opened() {
                return opened;
            },
            open: () => show(true),
            close: () => show(false),
            set,
        };
    }

    // -- The menu button -------------------------------------------------------------

    /** The gap between a menu and its button, and the least between a menu and the window's edges. */
    const MENU_GAP = 4;
    const MENU_EDGE = 8;

    /** How many menu buttons there are, so each menu's parts have ids of their own. */
    let menuButtons = 0;

    /**
     * An icon button with a small arrow, opening a menu of choices: each an
     * icon, a name and a line on what it does, the chosen one with a tick. For
     * a choice that's seldom changed, where a select's words don't fit.
     *
     * The button shows the chosen choice's icon, and its tooltip and its name
     * are "Link Access: Public". Enter, Space or Down opens the menu, on the
     * chosen one; Up, Down, Home and End move, Enter or Space chooses, Escape
     * closes, and Tab closes and goes on from the button. A click elsewhere or
     * a scroll that moves the button closes it too. It's a popover, so nothing it's in cuts it off,
     * and it opens below the button, or above where there's more room.
     *
     * A choice's disabled is why it can't be chosen, shown in place of its
     * help. onChange(value) is called when a person chooses another one;
     * set() changes the choice, or the choices, without calling it. The app
     * disables it through button.disabled.
     * @param {{
     *   label: string,
     *   choices: { value: string, icon: string, name: string, help?: string, disabled?: string }[],
     *   value: string,
     *   onChange?: (value: string) => void,
     * }} options
     * @returns {{ element: HTMLElement, button: HTMLButtonElement, readonly value: string, set(state: { value?: string, choices?: object[] }): void }}
     */
    function menuButton(options = {}) {
        const fail = (message) => {
            throw new Error(`kit.ui.menuButton(): ${message}`);
        };
        const text = (value) => typeof value === "string" && value !== "";
        const known = (given, keys, where) => {
            const extra = Object.keys(given).find((key) => !keys.includes(key));
            if (extra !== undefined) fail(`${where} has no option "${extra}".`);
        };
        /** The choices, checked and copied, so the app changing its own list later changes nothing here. */
        const checkChoices = (given) => {
            if (!Array.isArray(given) || given.length === 0) fail("choices must be a list of { value, icon, name, help, disabled }.");
            const copies = given.map((choice, i) => {
                if (choice === null || typeof choice !== "object") fail(`choices[${i}] must be { value, icon, name, help, disabled }.`);
                known(choice, ["value", "icon", "name", "help", "disabled"], `choices[${i}]`);
                for (const key of ["value", "name"]) if (!text(choice[key])) fail(`choices[${i}].${key} must be text.`);
                if (!text(choice.icon)) fail(`choices[${i}].icon must be a Material Icons Round glyph.`);
                if (choice.help !== undefined && !text(choice.help)) fail(`choices[${i}].help must be text, or left out.`);
                if (choice.disabled !== undefined && !text(choice.disabled)) fail(`choices[${i}].disabled must be why it can't be chosen, or left out.`);
                return { ...choice };
            });
            if (new Set(copies.map((choice) => choice.value)).size < copies.length) fail("choices must each have a value of their own.");
            return copies;
        };
        const checkValue = (given, among) => {
            if (!among.some((choice) => choice.value === given)) fail("value must be one of the choices' values.");
        };
        if (options === null || typeof options !== "object") fail("options must be { label, choices, value, onChange }.");
        known(options, ["label", "choices", "value", "onChange"], "it");
        const { label, onChange } = options;
        if (!text(label)) fail("label must be text.");
        let choices = checkChoices(options.choices);
        let { value } = options;
        checkValue(value, choices);
        if (onChange !== undefined && typeof onChange !== "function") fail("onChange must be a function, or left out.");

        const id = `kit-menu-${++menuButtons}`;
        const glyph = icon("");
        const button = el("button", {
            className: "btn btn-sm btn-outline-secondary kit-icon-button kit-menu-toggle",
            attrs: { type: "button", "aria-haspopup": "menu", "aria-expanded": "false", "aria-controls": id },
        }, [glyph, icon("arrow_drop_down", "kit-menu-arrow")]);
        // tabindex: a press between its items is the menu's, so it doesn't pick the card it's in.
        const menu = el("div", { className: "kit-menu", attrs: { id, role: "menu", "aria-label": label, popover: "manual", tabindex: "-1" } });
        const element = el("span", { className: "kit-menu-button" }, [button, menu]);

        /** Each choice's item and its parts, in order. An item stays as its choice changes, so it keeps the focus. */
        const items = [];
        function addItem() {
            const i = items.length;
            const part = { glyph: icon("", "kit-menu-icon"), tick: icon("check", "kit-menu-tick") };
            part.name = el("span", { className: "kit-menu-name kit-beside-icon", attrs: { id: `${id}-${i}-name` } });
            part.help = el("span", { className: "kit-menu-help kit-beside-icon", attrs: { id: `${id}-${i}-help` } });
            part.item = el("button", {
                className: "kit-menu-item",
                attrs: { type: "button", role: "menuitemradio", tabindex: "-1", "aria-labelledby": part.name.id },
            }, [part.glyph, el("span", { className: "kit-menu-words" }, [part.name, part.help]), part.tick]);
            part.item.addEventListener("click", () => choose(choices[i]));
            menu.append(part.item);
            items.push(part);
        }

        const chosen = () => choices.findIndex((choice) => choice.value === value);
        function draw() {
            const now = choices[chosen()];
            glyph.textContent = now.icon;
            button.title = `${label}: ${now.name}`;
            button.setAttribute("aria-label", button.title);
            while (items.length < choices.length) addItem();
            while (items.length > choices.length) items.pop().item.remove();
            choices.forEach((choice, i) => {
                const part = items[i];
                // aria-disabled, not disabled: it can still be reached, so its reason is read out.
                const line = choice.disabled ?? choice.help ?? "";
                part.glyph.textContent = choice.icon;
                part.name.textContent = choice.name;
                part.help.textContent = line;
                part.help.hidden = line === "";
                part.tick.classList.toggle("on", choice === now);
                part.item.setAttribute("aria-checked", String(choice === now));
                if (line === "") part.item.removeAttribute("aria-describedby");
                else part.item.setAttribute("aria-describedby", part.help.id);
                if (choice.disabled === undefined) part.item.removeAttribute("aria-disabled");
                else part.item.setAttribute("aria-disabled", "true");
            });
        }

        /** What hears a click elsewhere or a scroll while the menu is open; null while it's closed. */
        let listening = null;

        /** Where the button was when the menu was last placed. */
        let placedAt = null;

        /** The button's corner radius as it's drawn: its roundest corner, as a group can square some, and at most half its height. */
        function buttonRadius(height) {
            const style = getComputedStyle(button);
            const corners = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];
            return Math.min(height / 2, Math.max(...corners.map(parseFloat)));
        }

        /** Under the button, or over it where there's more room, its right edge on the button's where that fits, and its corners the button's. */
        function place() {
            const at = button.getBoundingClientRect();
            placedAt = at;
            menu.style.setProperty("--kit-menu-radius", `${buttonRadius(at.height)}px`);
            const width = menu.offsetWidth;
            const height = menu.scrollHeight + menu.offsetHeight - menu.clientHeight;
            const below = innerHeight - at.bottom - MENU_GAP - MENU_EDGE;
            const above = at.top - MENU_GAP - MENU_EDGE;
            const down = height <= below || below >= above;
            const room = Math.max(0, down ? below : above);
            const left = at.right - width >= MENU_EDGE ? at.right - width : at.left;
            menu.style.maxHeight = `${room}px`;
            menu.style.top = `${down ? at.bottom + MENU_GAP : at.top - MENU_GAP - Math.min(height, room)}px`;
            menu.style.left = `${Math.max(MENU_EDGE, Math.min(left, innerWidth - MENU_EDGE - width))}px`;
        }

        /** Keep it by its button while it's open, as the page changes round it, and close it once that can't be pressed. */
        function follow() {
            if (!listening) return;
            if (button.matches(":disabled") || !button.checkVisibility() || !menu.matches(":popover-open")) {
                close();
                return;
            }
            place();
            requestAnimationFrame(follow);
        }

        function open() {
            if (listening) return;
            listening = new AbortController();
            const { signal } = listening;
            button.setAttribute("aria-expanded", "true");
            menu.showPopover();
            place();
            items[chosen()].item.focus();
            document.addEventListener("pointerdown", (event) => {
                if (!element.contains(event.target)) close();
            }, { capture: true, signal });
            document.addEventListener("scroll", (event) => {
                // Only what the button is in. A scroll from just before it opened is only heard now, and hasn't moved it since.
                const { top, left } = button.getBoundingClientRect();
                if (event.target.contains(button) && (top !== placedAt.top || left !== placedAt.left)) close({ focusBack: true });
            }, { capture: true, signal });
            addEventListener("blur", () => close({ focusBack: true }), { signal });
            requestAnimationFrame(follow);
        }

        /** Close it; with focusBack, the focus goes back to the button, and otherwise stays where it went. */
        function close({ focusBack = false } = {}) {
            if (!listening) return;
            listening.abort();
            listening = null;
            button.setAttribute("aria-expanded", "false");
            if (focusBack) button.focus({ preventScroll: true });
            if (menu.matches(":popover-open")) menu.hidePopover();
        }

        function choose(choice) {
            if (!listening || choice.disabled !== undefined || button.matches(":disabled")) return;
            close({ focusBack: true });
            if (choice.value === value) return;
            value = choice.value;
            draw();
            onChange?.(value);
        }

        button.addEventListener("click", () => {
            if (listening) close({ focusBack: true });
            else open();
        });
        /** While it's open the menu has the keyboard: a list's own keys (Escape, Delete, Ctrl+A) aren't for the list. Tab leaves it. */
        function keepKey(event) {
            if (event.key !== "Tab") event.stopPropagation();
            // It would select the whole page.
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") event.preventDefault();
        }
        button.addEventListener("keydown", (event) => {
            if (listening) keepKey(event);
            // Enter held down as it chose: it doesn't open the menu again.
            if (event.key === "Enter" && event.repeat) event.preventDefault();
            if (event.key === "ArrowDown") {
                event.preventDefault();
                if (listening) items[chosen()].item.focus();
                else open();
            } else if (listening && (event.key === "Escape" || event.key === "Tab")) {
                // Still open with the focus here: a press on the button, let go of somewhere else.
                if (event.key === "Escape") event.preventDefault();
                close();
            }
        });
        menu.addEventListener("keydown", (event) => {
            keepKey(event);
            const last = items.length - 1;
            const at = items.findIndex(({ item }) => item === document.activeElement);
            const to = {
                ArrowDown: at === last ? 0 : at + 1,
                ArrowUp: at <= 0 ? last : at - 1,
                Home: 0,
                End: last,
            }[event.key];
            if (to !== undefined) {
                event.preventDefault();
                items[to].item.focus();
            } else if (event.key === "Escape") {
                event.preventDefault();
                close({ focusBack: true });
            } else if (event.key === "Tab") {
                // On from the button, as if the menu had never been there.
                close({ focusBack: true });
            } else if (event.key === "Enter" && event.repeat) {
                // Held down as it opened.
                event.preventDefault();
            }
        });
        // The focus gone somewhere else (a prompt, say): never left open behind it.
        menu.addEventListener("focusout", (event) => {
            if (event.relatedTarget && !element.contains(event.relatedTarget)) close();
        });

        draw();
        return {
            element,
            button,
            get value() {
                return value;
            },
            set(state) {
                if (state === null || typeof state !== "object") fail("set() takes { value, choices }.");
                known(state, ["value", "choices"], "set()");
                const next = state.choices === undefined ? choices : checkChoices(state.choices);
                const nextValue = state.value === undefined ? value : state.value;
                checkValue(nextValue, next);
                // The items are drawn again in place, so the focus follows its choice, or goes to the chosen one if it's gone.
                const held = items.findIndex(({ item }) => item === document.activeElement);
                const heldValue = choices[held]?.value;
                choices = next;
                value = nextValue;
                draw();
                if (held < 0) return;
                const to = choices.findIndex((choice) => choice.value === heldValue);
                items[to < 0 ? chosen() : to].item.focus();
            },
        };
    }

    // -- The stepped slider ----------------------------------------------------------

    /** The most values a stepped slider takes: a wider range is a number field. */
    const STEP_MOST = 10;

    /**
     * A choice of a few whole numbers (Transfers at once, 1 to 6): a native
     * range, so the arrows, Home, End and a screen reader work as they always
     * do, over a line with a node per value (a dot and its number) that the
     * knob snaps to. The line and the nodes up to the knob fill in the accent
     * as it moves. The range is named by the label, says its value in words
     * from valueText(n), and is described by the help line, from help(n);
     * both follow the knob as it moves. onChange(n) is called once a value is
     * chosen (on change: at each key press, or as a drag lets go), not at
     * every step of a drag. set(n) moves it without calling onChange. The
     * app disables it through input.disabled.
     * @param {{
     *   id: string,
     *   label: string,
     *   min: number,
     *   max: number,
     *   value: number,
     *   valueText?: (n: number) => string,
     *   help?: (n: number) => string,
     *   onChange?: (n: number) => void,
     * }} options
     * @returns {{ element: HTMLElement, input: HTMLInputElement, set(n: number): void }}
     */
    function stepSlider(options = {}) {
        const fail = (message) => {
            throw new Error(`kit.ui.stepSlider(): ${message}`);
        };
        const text = (value) => typeof value === "string" && value !== "";
        if (options === null || typeof options !== "object") fail("options must be { id, label, min, max, value, … }.");
        const known = ["id", "label", "min", "max", "value", "valueText", "help", "onChange"];
        const extra = Object.keys(options).find((key) => !known.includes(key));
        if (extra !== undefined) fail(`it has no option "${extra}".`);
        const { id, label, min, max, value, valueText, help, onChange } = options;
        if (!text(id) || /\s/.test(id)) fail("id must be the range's id, with no spaces.");
        if (!text(label)) fail("label must be text.");
        if (!Number.isInteger(min) || !Number.isInteger(max)) fail("min and max must be whole numbers.");
        if (max <= min) fail("max must be more than min.");
        if (max - min + 1 > STEP_MOST) fail(`it takes at most ${STEP_MOST} values, and ${min} to ${max} is ${max - min + 1}: a wider range is a number field.`);
        for (const [key, fn] of Object.entries({ valueText, help, onChange })) {
            if (fn !== undefined && typeof fn !== "function") fail(`${key} must be a function, or left out.`);
        }
        const whole = (n, where) => {
            if (!Number.isInteger(n) || n < min || n > max) fail(`${where} must be a whole number from ${min} to ${max}.`);
        };
        whole(value, "value");
        const said = (fn, n, key) => {
            const words = fn(n);
            if (!text(words)) fail(`${key}(${n}) must return text.`);
            return words;
        };

        const input = el("input", { className: "form-range", attrs: { type: "range", id, min: String(min), max: String(max), step: "1" } });
        const helpLine = help && el("div", { className: "form-text kit-step-help", attrs: { id: `${id}-help` } });
        if (helpLine) input.setAttribute("aria-describedby", helpLine.id);
        const fill = el("div", { className: "kit-step-fill" });
        const nodes = [];
        for (let n = min; n <= max; n++) {
            nodes.push(el("span", { className: "kit-step-node" }, [
                el("span", { className: "kit-step-dot" }),
                el("span", { className: "kit-step-number", text: String(n) }),
            ]));
        }
        const slider = el("div", { className: "kit-step-slider" }, [
            fill,
            input,
            // The numbers are what the range says itself.
            el("div", { className: "kit-step-nodes", attrs: { "aria-hidden": "true" } }, nodes),
        ]);
        const element = el("div", { className: "kit-step-field" }, [
            el("label", { className: "form-label", text: label, attrs: { for: id } }),
            slider,
            helpLine,
        ]);

        /** Draw n: the fill to the knob, the nodes up to it, its words and its help. */
        function draw(n) {
            slider.style.setProperty("--kit-step", String((n - min) / (max - min)));
            nodes.forEach((node, i) => node.classList.toggle("on", i <= n - min));
            if (valueText) input.setAttribute("aria-valuetext", said(valueText, n, "valueText"));
            if (helpLine) helpLine.textContent = said(help, n, "help");
        }

        input.addEventListener("input", () => draw(Number(input.value)));
        input.addEventListener("change", () => onChange?.(Number(input.value)));

        function set(n) {
            whole(n, "set()");
            input.value = String(n);
            draw(n);
        }
        set(value);
        return { element, input, set };
    }

    // -- Keys ----------------------------------------------------------------------

    /** The input types a person doesn't type into: a key pressed there is still the page's. */
    const NOT_TYPED = /^(checkbox|radio|button|submit|reset|range|file|color|image)$/;

    /**
     * Whether a key pressed now goes into something being typed in: a text
     * field, a text area, or anything editable. A select isn't: it keeps the
     * focus after a choice, and would swallow the next Escape or Delete.
     * @param {Element | null} [target] - What has the focus; the active element if not given.
     */
    function isTyping(target = document.activeElement) {
        if (!(target instanceof Element)) return false;
        if (target instanceof HTMLTextAreaElement) return true;
        if (target instanceof HTMLInputElement) return !NOT_TYPED.test(target.type);
        return target.isContentEditable === true;
    }

    /** Whether a modal is open: a prompt (a modal dialog), or one of Bootstrap's. */
    const modalOpen = () => document.querySelector("dialog[open]:modal, .modal.show") !== null;

    /**
     * Listen for the page's own shortcuts (Delete, Escape, Ctrl+A on a list),
     * the house's way: the handler isn't called while someone is typing, while
     * a modal owns the keyboard, or, given a view, while another view shows.
     * @param {(event: KeyboardEvent) => void} handler
     * @param {{ view?: string }} [options] - view: the shell's view (mountShell) the keys belong to.
     * @returns {() => void} Stops listening.
     */
    function onKey(handler, { view } = {}) {
        if (typeof handler !== "function") throw new Error("kit.keys.onKey(): the handler must be a function.");
        if (view !== undefined && (typeof view !== "string" || view === "")) throw new Error("kit.keys.onKey(): view must be a view's name.");
        const listener = (event) => {
            if (event.defaultPrevented || isTyping(event.target) || modalOpen()) return;
            if (view !== undefined && document.querySelector(".app-shell")?.dataset.view !== view) return;
            handler(event);
        };
        document.addEventListener("keydown", listener);
        return () => document.removeEventListener("keydown", listener);
    }

    // -- Format ------------------------------------------------------------------
    //
    // The house's wording for numbers, from File Converter's core/display.js:
    // every count on screen goes through countOf(), so "1 files" can't happen.

    /**
     * The word that agrees with a count: one when n is 1, else many, or one
     * with an "s". plural(1, "file") is "file"; plural(3, "needs", "need") is "need".
     */
    function plural(n, one, many) {
        return n === 1 ? one : (many === undefined ? `${one}s` : many);
    }

    /** 18000 as "18,000": a count grouped by thousands. */
    function groupDigits(n) {
        const num = Number(n);
        if (!Number.isFinite(num)) return String(n);
        const sign = num < 0 ? "-" : "";
        return sign + String(Math.trunc(Math.abs(num))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    }

    /** A count with its word: "1 file", "3 files", "18,000 frames". */
    function countOf(n, one, many) {
        return `${groupDigits(n)} ${plural(n, one, many)}`;
    }

    /** A size in bytes, short: "512 B", "1.5 KB", "12 MB" (binary units, one decimal below 10). Null if unknown. */
    function formatBytes(bytes) {
        if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return null;
        if (bytes < 1024) return `${Math.round(bytes)} B`;
        const units = ["KB", "MB", "GB", "TB"];
        let value = bytes / 1024;
        let i = 0;
        while (value >= 1024 && i < units.length - 1) {
            value /= 1024;
            i++;
        }
        // Rounding up to 1024 of a unit reads as the next one.
        if (Math.round(value) >= 1024 && i < units.length - 1) {
            value /= 1024;
            i++;
        }
        return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[i]}`;
    }

    /** Seconds left, terse: "45s", "2m 05s", "1h 02m". Null if unknown. */
    function formatEta(seconds) {
        if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
        const total = Math.round(seconds);
        if (total < 60) return `${total}s`;
        const m = Math.floor(total / 60);
        const s = total % 60;
        if (m < 60) return `${m}m ${String(s).padStart(2, "0")}s`;
        return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
    }

    /** Seconds as a clock: "9:05", "1:02:03". Null if unknown. */
    function formatDuration(seconds) {
        if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
        const total = Math.round(seconds);
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const pad = (n) => String(n).padStart(2, "0");
        return h > 0 ? `${h}:${pad(m)}:${pad(total % 60)}` : `${m}:${pad(total % 60)}`;
    }

    /** The short words Title Case leaves in lower case, unless one starts the item. */
    const MINOR_WORDS = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "from", "in", "into", "nor", "of", "on", "or", "per", "the", "to", "via", "with"]);

    /**
     * Words in Title Case, as an item between bullets is: each word's first
     * letter capitalised, and the rest left as given ("MP4 file" is "MP4
     * File"), bar the short words after the first ("end-to-end" is
     * "End-to-End").
     */
    function titleCase(words) {
        let first = true;
        return words.replace(/[^\s-]+/g, (word) => {
            const minor = !first && MINOR_WORDS.has(word.toLowerCase());
            first = false;
            return minor ? word : word[0].toUpperCase() + word.slice(1);
        });
    }

    /**
     * The line after a batch has run, its clauses between bullets in Title
     * Case: "3 Files Converted · 1 Failed · 1 Skipped · 2 Cancelled", or the
     * sentence "Nothing converted". Skipped (the person chose to leave it out)
     * and cancelled (the run was stopped) are told apart. The first count
     * names the item. The app's words are given in lower case, as in a
     * sentence; the kit title-cases them.
     * @param {{ done?: number, failed?: number, skipped?: number, cancelled?: number }} counts
     * @param {{ one: string, many?: string, done: string }} words - the item ("file") and what done means ("converted").
     */
    function summarise({ done = 0, failed = 0, skipped = 0, cancelled = 0 } = {}, { one, many, done: doneWord } = {}) {
        if (typeof one !== "string" || typeof doneWord !== "string") throw new Error("kit.format.summarise(): words must name the item (one) and what done is (done).");
        const parts = [];
        const count = (n) => (parts.length === 0 ? countOf(n, one, many) : groupDigits(n));
        if (done > 0) parts.push(`${count(done)} ${doneWord}`);
        if (failed > 0) parts.push(`${count(failed)} failed`);
        if (skipped > 0) parts.push(`${count(skipped)} skipped`);
        if (cancelled > 0) parts.push(`${count(cancelled)} cancelled`);
        return parts.length > 0 ? parts.map(titleCase).join(" · ") : `Nothing ${doneWord}`;
    }

    // -- Checkboxes ------------------------------------------------------------
    //
    // A checkbox a person ticks has its tick drawn (kit.css, kit-tick-draw).
    // The mark that asks for it is set on the change a person makes, and
    // cleared once the tick is drawn: one the page puts there springs up instead,
    // and a box shown again after being hidden has its tick there already.
    // It's drawn on an empty box only. A dash turns into the tick instead, and
    // one still shrinking away springs back (kit.css).

    /** Whether an element is one of Bootstrap's checkboxes, not a switch: a mixed one has no switch's role. */
    const isCheckbox = (el) => el instanceof HTMLInputElement && el.type === "checkbox"
        && el.classList.contains("form-check-input") && el.getAttribute("role") !== "switch" && !el.closest(".form-switch");

    document.addEventListener("change", (event) => {
        if (!isCheckbox(event.target)) return;
        const box = event.target;
        // The change is only now being drawn, so this is still what the box showed before it.
        if (!box.checked || getComputedStyle(box, "::after").scale !== "0") {
            delete box.dataset.kitTick;
            return;
        }
        box.dataset.kitTick = "draw";
        // Once the app's own handlers have run: one may have emptied or half ticked the box, so nothing is
        // being drawn. A drawing cut short later, by either or by being hidden, rejects its finished.
        requestAnimationFrame(async () => {
            const drawing = box.getAnimations({ subtree: true }).find((a) => a.animationName === "kit-tick-draw");
            await drawing?.finished.catch(() => {});
            delete box.dataset.kitTick;
        });
    }, true);

    // An empty box waits in the dash's shape (kit.css), so a tick its page puts
    // there would grow as a dash that turns into one. Its shape is given to it
    // at once instead, while it's still too small to see, and it only grows.
    // Hundreds of cards can be ticked together, and listing what moves costs
    // as much for one box as for all, so they're gathered and done in one go. A
    // frame asked for by these events is the one they're in, before it's drawn.
    const growing = new Set();
    const shapeTicks = () => {
        const shapes = [];
        const fromNothing = new Set();
        for (const a of document.getAnimations()) {
            if (a.effect?.pseudoElement !== "::after" || !growing.has(a.effect.target)) continue;
            if (a.transitionProperty !== "scale") shapes.push(a);
            else if (a.effect.getKeyframes()[0].scale === "0") fromNothing.add(a.effect.target);
        }
        growing.clear();
        for (const a of shapes) if (fromNothing.has(a.effect.target)) a.finish();
    };
    document.addEventListener("transitionrun", (event) => {
        const box = event.target;
        if (event.propertyName !== "scale" || event.pseudoElement !== "::after" || !isCheckbox(box) || !box.checked || box.indeterminate) return;
        if (growing.size === 0) requestAnimationFrame(shapeTicks);
        growing.add(box);
    }, true);

    window.kit = {
        ui: { mountShell, toast, confirm, dialog, progress, actionBar, dropZone, busy, statusLine, card, cardGrid, bulkBar, switchField, mixedField, settingsCard, menuButton, stepSlider },
        format: { plural, countOf, groupDigits, formatBytes, formatEta, formatDuration, summarise },
        keys: { isTyping, onKey },
    };
})();
