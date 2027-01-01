"use strict";

// The demo's page: kit.ui.mountShell() builds the frame around its three
// sections and its own Settings tab, then the page shows what each bridge and
// each of the kit's page files gave it, and marks itself ready
// (body[data-ready]), which the tests wait for.

const $ = (id) => document.getElementById(id);

/** Show a check's result in its row, or what went wrong. */
async function show(id, check) {
    try {
        $(id).textContent = await check();
    } catch (err) {
        $(id).textContent = `Failed: ${err.message}`;
    }
}

/** Show the theme theme.js stamped on <html>, and each change to it. */
function showTheme() {
    const names = { dark: "Dark", light: "Light" };
    const update = () => {
        $("theme").textContent = names[document.documentElement.getAttribute("data-bs-theme")] ?? "Missing";
    };
    update();
    new MutationObserver(update).observe(document.documentElement, { attributeFilter: ["data-bs-theme"] });
}

/** The General tab's switch. */
let accentSwitch = null;

/**
 * The demo's own Settings tab: one setting of its own, a switch kept through
 * the kit's settings:set as it's changed, with no save button.
 */
function renderGeneral(pane) {
    accentSwitch = window.kit.ui.switchField({
        id: "show-accent-sample",
        label: "Show the accent sample",
        help: {
            on: "The Overview shows the accent's text, a link and a bar.",
            off: "The Overview leaves the accent sample out.",
        },
        onChange: async (checked) => applySettings(await window.kitAPI.setSettings({ showAccentSample: checked })),
    });
    pane.replaceChildren(accentSwitch.element, ...serverCards());
}

/** A field under its label, for a server's settings. */
function serverField(label, id, value) {
    const wrap = document.createElement("div");
    const name = Object.assign(document.createElement("label"), { className: "form-label small mb-1", htmlFor: id, textContent: label });
    const input = Object.assign(document.createElement("input"), { className: "form-control form-control-sm", type: "number", min: "1", id, value });
    wrap.append(name, input);
    return wrap;
}

/**
 * Two servers, each in a kit.ui.settingsCard(), as Dropgate lists its own: its
 * address and status always there, its settings opened by the header bar, and
 * its buttons under them. Set as Default moves the badge.
 */
function serverCards() {
    const servers = [
        { id: "home", name: "Home Server", address: "https://files.example.org", icon: "dns", state: { text: "Online · Version 4.1.0", tone: "success" } },
        { id: "backup", name: "Backup Server", address: "http://192.168.1.20:52443", icon: "lan", state: { text: "Not Checked", tone: "muted" } },
    ];
    const button = (label, onClick) => {
        const b = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-sm btn-outline-secondary", textContent: label });
        b.addEventListener("click", () => onClick(b));
        return b;
    };
    const arrow = (glyph, label, onClick) => {
        const b = button("", onClick);
        b.classList.add("kit-icon-button");
        b.title = label;
        b.setAttribute("aria-label", label);
        const icon = Object.assign(document.createElement("span"), { className: "material-icons-round", textContent: glyph });
        icon.setAttribute("aria-hidden", "true");
        b.append(icon);
        return b;
    };
    const cards = servers.map(({ id, name, address, icon, state }) => {
        const line = window.kit.ui.statusLine(state);
        const fallback = window.kit.ui.switchField({
            id: `${id}-fallback`,
            label: "Allow Fallback",
            help: {
                on: "If this server can't take a new upload, the next one is tried.",
                off: "New uploads go to this server only.",
            },
        });
        const test = button("Test", async (b) => {
            const restore = window.kit.ui.busy(b, "Testing…");
            line.set({ text: "Checking…", tone: "running" });
            await new Promise((resolve) => setTimeout(resolve, 800));
            line.set({ text: "Online · Version 4.1.0", tone: "success" });
            restore();
        });
        const setDefault = button("Set as Default", () => makeDefault(id));
        const up = arrow("arrow_upward", "Move Up", () => move(id, -1));
        const down = arrow("arrow_downward", "Move Down", () => move(id, 1));
        const card = window.kit.ui.settingsCard({
            icon,
            title: name,
            summary: [Object.assign(document.createElement("div"), { className: "demo-address", textContent: address }), line.element],
            body: [serverField("Max downloads", `${id}-downloads`, "10"), fallback.element],
            footer: [test, setDefault, up, down],
        });
        return { id, card, setDefault, up, down };
    });
    function makeDefault(id) {
        for (const server of cards) {
            server.card.set({ badge: server.id === id ? "Default" : "" });
            server.setDefault.hidden = server.id === id;
        }
    }
    const list = document.createElement("div");
    list.className = "demo-servers";
    /** Move a server up (-1) or down (1), and keep the keyboard on its button, or on the other once it's at an end. */
    function move(id, by) {
        const from = cards.findIndex((server) => server.id === id);
        const [server] = cards.splice(from, 1);
        cards.splice(from + by, 0, server);
        drawOrder();
        const [pressed, other] = by < 0 ? [server.up, server.down] : [server.down, server.up];
        (pressed.disabled ? other : pressed).focus();
    }
    function drawOrder() {
        list.append(...cards.map(({ card }) => card.element));
        cards.forEach(({ up, down }, i) => {
            up.disabled = i === 0;
            down.disabled = i === cards.length - 1;
        });
    }
    makeDefault("home");
    drawOrder();
    return [list];
}

/** Put the demo's settings in place. */
function applySettings(settings) {
    accentSwitch.set(settings.showAccentSample);
    $("accent-sample").classList.toggle("d-none", !settings.showAccentSample);
}

// -- The Queue -------------------------------------------------------------------
//
// kit.ui.card() as the two apps use it: files to convert, with File Converter's
// format row and output line, and transfers, with Dropgate's "To" row and the
// link a finished upload gives. Each is drawn from its state, and its buttons
// move it on as the app would, a pause or a resume taking a moment. They sit
// in kit.ui.cardGrid(), which selects them, under kit.ui.bulkBar(): uploads
// waiting to start can all be sent somewhere else at once, and what's
// selected can be removed (or with Delete, the app's own key).

/** The Queue's grid, and what each card is: its item, by the card. */
let queue = null;
const items = new Map();

/** A select for a card's route, named for what it chooses. */
function routeSelect(name, options, value) {
    const select = document.createElement("select");
    select.className = "form-select form-select-sm";
    select.setAttribute("aria-label", name);
    for (const [optionValue, label] of options) select.append(new Option(label, optionValue));
    select.value = value;
    return select;
}

const FORMATS = [["", "Choose format…"], ["mp4", "MP4"], ["webm", "WebM"], ["gif", "GIF"], ["png", "PNG Frames"], ["mp3", "MP3"], ["webp", "WebP"]];
const SERVERS = [["drop", "Example Drop (Default)"], ["family", "Family Files"], ["nas", "NAS"]];
const FOLDERS = [["downloads", "Downloads"], ["videos", "Videos"]];

/** Who can open an upload's link. NAS has no accounts, so it can't tell people apart. */
const accessChoices = (server) => [
    { value: "public", icon: "public", name: "Public", help: "Anyone with the link can open it." },
    { value: "people", icon: "group", name: "People You Choose", help: "They sign in to open it.", ...(server === "nas" ? { disabled: "Not Supported" } : {}) },
    { value: "private", icon: "lock", name: "Private", help: "Only you can open it." },
];

/** What the demo's buttons say they'd do, in a toast. */
const says = (message) => () => window.kit.ui.toast(message, { type: "info" });

/** Draw an item again in the state it's moved to; a pause or a resume takes a moment, with its button busy. */
function moveTo(item, state, { button, busyLabel } = {}) {
    if (button) window.kit.ui.busy(button, busyLabel);
    const move = () => {
        item.state = state;
        item.draw();
    };
    if (button) setTimeout(move, 700);
    else move();
}

/** A file to convert, as File Converter draws one. */
function conversion(spec) {
    const item = { ...spec, upload: false };
    const select = routeSelect(`Convert ${spec.name} to`, FORMATS, spec.target);
    const output = document.createElement("button");
    output.type = "button";
    output.className = "demo-output";
    output.textContent = spec.output ?? "";
    output.addEventListener("click", says("Advanced Options open here."));
    const card = window.kit.ui.card({
        icon: spec.icon,
        name: spec.name,
        onConfigure: spec.seconds ? () => chooseFrame(item) : says("Advanced Options open here."),
        onRemove: () => removeFromQueue(card),
        route: { from: spec.from, control: select },
    });
    item.draw = () => {
        const states = {
            ready: { status: { text: "Ready", tone: "ready" } },
            running: { status: { text: "Converting", tone: "running" }, percent: item.percent, locked: true, actions: [{ label: "Cancel", variant: "outline-danger", onClick: () => moveTo(item, "cancelled") }] },
            done: { status: { text: "Done", tone: "success" }, actions: [{ label: "Show in Folder", onClick: says("The file shows in its folder here.") }] },
            failed: { status: { text: "Failed: The file ended early.", tone: "danger" }, actions: [{ label: "Retry", onClick: () => moveTo(item, "ready") }] },
            cancelled: { status: { text: "Cancelled", tone: "muted" }, actions: [{ label: "Retry", onClick: () => moveTo(item, "ready") }] },
        };
        output.disabled = item.state === "running";
        item.removable = !states[item.state].locked;
        card.update({ meta: item.meta, settings: item.settings, rows: item.output ? [output] : [], ...states[item.state] });
    };
    item.draw();
    items.set(card, item);
    return card;
}

/** A transfer, as Dropgate draws one: an upload to a server, or a download from a link. */
function transfer(spec) {
    const upload = spec.icon !== "download";
    const item = { ...spec, upload };
    const select = upload ? routeSelect("Upload to", SERVERS, spec.server) : routeSelect("Save to", FOLDERS, "downloads");
    // An upload's Link Access, beside its server.
    const access = upload ? window.kit.ui.menuButton({ label: "Link Access", choices: accessChoices(spec.server), value: "public" }) : null;
    /** A server that can't do what was chosen puts it back to Public. */
    const accessFor = (server) => {
        const choices = accessChoices(server);
        const kept = choices.some((choice) => choice.value === access.value && !choice.disabled);
        access.set({ choices, ...(kept ? {} : { value: "public" }) });
    };
    if (upload) select.addEventListener("change", () => accessFor(select.value));
    const link = document.createElement("input");
    link.className = "form-control form-control-sm demo-link";
    link.readOnly = true;
    link.value = spec.link ?? "";
    link.setAttribute("aria-label", "Link");
    const card = window.kit.ui.card({
        icon: spec.icon,
        name: spec.name,
        onConfigure: upload ? () => openAdvanced([card]) : says("Advanced Options open here."),
        onRemove: () => removeFromQueue(card),
        route: { label: upload ? "To" : "Save to", control: upload ? [select, access.element] : select },
    });
    item.options = spec.options ?? { lifetime: { value: 7, unit: "days" }, downloads: 10, fallback: false };
    item.send = (server) => {
        item.server = server;
        select.value = server;
        accessFor(server);
    };
    item.draw = () => {
        const cancel = { label: "Cancel", variant: "outline-danger", onClick: () => moveTo(item, "cancelled") };
        const files = item.files > 1 ? ` · File ${item.fileAt} of ${item.files}` : "";
        const states = {
            reading: { name: "Reading the link…", status: { text: "Reading Files…", tone: "running" }, route: false, locked: true },
            ready: { status: { text: "Ready", tone: "ready" }, actions: [{ label: "Upload", variant: "primary", onClick: () => moveTo(item, "running") }] },
            // Locked, but it hasn't started, so it can still be taken off the queue.
            queued: { status: { text: "Queued: Starts when one of the 3 running finishes.", tone: "muted" }, locked: true, canRemove: true, actions: [cancel] },
            running: {
                status: { text: `Uploading · ${item.percent}% Complete${files}`, tone: "running" }, percent: item.percent, locked: true,
                actions: [{ label: "Pause", onClick: (button) => moveTo(item, "paused", { button, busyLabel: "Pausing…" }) }, cancel],
            },
            paused: {
                status: { text: "Paused. Kept until 14:32.", tone: "warning" }, percent: item.percent, paused: true, locked: true,
                actions: [{ label: "Resume", onClick: (button) => moveTo(item, "running", { button, busyLabel: "Resuming…" }) }, cancel],
            },
            done: {
                status: { text: "Uploaded · End-to-End Encrypted", tone: "success" }, rows: [link], locked: true,
                actions: [
                    { label: "Copy Link", onClick: () => navigator.clipboard.writeText(link.value).then(says("Copied the link.")) },
                    { label: "Delete", variant: "outline-danger", onClick: (button) => moveTo(item, "deleted", { button, busyLabel: "Deleting…" }) },
                ],
            },
            deleted: { status: { text: "Deleted", tone: "muted" }, locked: true },
            cancelled: { status: { text: "Cancelled", tone: "muted" }, actions: [{ label: "Retry", onClick: () => moveTo(item, "ready") }] },
        };
        const state = states[item.state];
        item.removable = state.canRemove ?? !state.locked;
        card.update({ name: item.name, meta: item.meta, settings: item.settings, ...state });
    };
    item.draw();
    items.set(card, item);
    return card;
}

/** Remove the cards that can go (not one at work), as Remove in the bar and the Delete key do. */
function removeAll(cards) {
    for (const card of cards.filter((c) => items.get(c).removable)) removeFromQueue(card);
}

/** The Queue's drop zone, the whole view while there's nothing in it. */
let queueZone = null;

function addToQueue(card) {
    queue.add(card);
    queueZone.hidden = true;
}

function removeFromQueue(card) {
    queue.remove(card);
    items.delete(card);
    queueZone.hidden = queue.cards.length > 0;
}

/** Take everything out of the Queue, for the menu's Empty Queue. */
function emptyQueue() {
    for (const card of queue.cards) removeFromQueue(card);
}

/** Files dropped on the Queue, or picked with its button, are uploads. */
function takeFiles() {
    const picker = Object.assign(document.createElement("input"), { type: "file", multiple: true, hidden: true });
    const add = (paths) => {
        for (const file of paths) addToQueue(transfer({ icon: "upload_file", name: file.split(/[\\/]/).pop(), server: "drop", state: "ready" }));
    };
    picker.addEventListener("change", () => {
        add(Array.from(picker.files, (file) => window.kitAPI.getPathForFile(file)));
        picker.value = "";
    });
    queueZone = window.kit.ui.dropZone($("queue-view"), {
        onPaths: add,
        icon: "upload_file",
        label: "Drag & Drop Files Here",
        onBrowse: () => picker.click(),
    }).zone;
    $("queue-box").prepend(queueZone);
    $("queue-view").append(picker);
}

/** The Queue: the two shapes side by side, in every tone between them, and the bar over them. */
function fillQueue() {
    queue = window.kit.ui.cardGrid($("queue"), { view: "queue" });
    const waiting = (cards) => cards.filter((card) => items.get(card).upload && items.get(card).state === "ready");
    const target = routeSelect("Upload to", SERVERS, "drop");
    // The bar labels it.
    target.removeAttribute("aria-label");
    target.addEventListener("change", () => {
        const scope = queue.selection.length > 0 ? queue.selection : queue.cards;
        for (const card of waiting(scope)) items.get(card).send(target.value);
    });
    const bar = window.kit.ui.bulkBar(queue, {
        noun: "item",
        target: {
            verb: "Upload",
            control: target,
            note: (scope, { all }) => (waiting(scope).length === 0 ? `No ${all ? "" : "selected "}upload is waiting to start` : ""),
        },
        actions: [
            {
                label: "Bulk Edit", variant: "primary", selection: true,
                onClick: (scope) => (waiting(scope).length > 0 ? openAdvanced(waiting(scope)) : window.kit.ui.toast("No selected upload is waiting to start.", { type: "info" })),
            },
            { label: "Remove", variant: "outline-danger", selection: true, enabled: (scope) => scope.some((card) => items.get(card).removable), onClick: removeAll },
        ],
    });
    takeFiles();
    bar.element.classList.add("mb-2");
    $("queue-box").before(bar.element);
    // Delete is the app's key: it knows which cards can go.
    window.kit.keys.onKey((event) => {
        if (event.key === "Delete" && queue.selection.length > 0) {
            event.preventDefault();
            removeAll(queue.selection);
        }
    }, { view: "queue" });
    for (const card of [
        conversion({ icon: "movie", name: "clip.mp4", from: "MP4", target: "png", meta: "1920×1080 · 2:14 · 48 MB", seconds: 134, settings: "Every 2nd Frame", output: "Writes about 2,010 images", state: "ready" }),
        transfer({ icon: "upload_file", name: "site-backup.tar", server: "family", meta: "3.1 GB", state: "paused", percent: 35 }),
        conversion({ icon: "movie", name: "talk.mov", from: "MOV", target: "mp4", meta: "3840×2160 · 41:07 · 6.2 GB", settings: "H.265 · CRF 26", state: "running", percent: 62 }),
        transfer({ icon: "upload_file", name: "quarterly-report.pdf", server: "drop", meta: "2.4 MB", state: "done", link: "https://drop.example.com/f5aa7a2f-c0de" }),
        conversion({ icon: "audio_file", name: "interview.wav", from: "WAV", target: "mp3", meta: "48 kHz · 12:30 · 126 MB", state: "failed" }),
        transfer({ icon: "upload_file", name: "receipts.csv", server: "drop", meta: "22 KB", state: "queued", options: { lifetime: { value: 12, unit: "hours" }, downloads: 1, fallback: true } }),
        transfer({ icon: "upload_file", name: "printer-manual.pdf", server: "nas", meta: "5.2 MB", settings: { text: "Not Encrypted · Plain HTTP", tone: "warning" }, state: "ready" }),
        conversion({ icon: "image", name: "poster.png", from: "PNG", target: "webp", meta: "2400×3600 · 8.1 MB", state: "done" }),
        transfer({ icon: "file_copy", name: "38 files", server: "drop", meta: "1.2 GB · IMG_2041.jpg and 37 More", state: "running", percent: 62, files: 38, fileAt: 24 }),
        conversion({ icon: "audio_file", name: "notes.m4a", from: "M4A", target: "mp3", meta: "44.1 kHz · 3:12 · 4.4 MB", state: "cancelled" }),
        transfer({ icon: "download", name: "Link from drop.example.com", meta: "drop.example.com", state: "reading" }),
    ]) addToQueue(card);
}

// -- Advanced Options ---------------------------------------------------------------
//
// kit.ui.dialog() as Dropgate uses it, from an upload's Advanced Options or the
// bar's Bulk Edit: how long the server keeps the files, and how many times
// they can be downloaded, each row with its help line, and Apply turned off
// while a value is more than the server allows. Where several uploads differ,
// a field says "(Mixed)" and the switch shows a dash, and what's left so stays
// as it is on each.

/** What the demo's servers allow. */
const MOST = { days: 30, downloads: 100 };

/** A form row, the house's way: its label, the control, and a help line that keeps its height and describes it. */
function formRow(id, label, control) {
    const row = document.createElement("div");
    const labelElement = document.createElement("label");
    labelElement.className = "form-label";
    labelElement.htmlFor = id;
    labelElement.textContent = label;
    const help = document.createElement("div");
    help.className = "form-text reserved";
    help.id = `${id}-help`;
    const field = control.matches("input, select") ? control : control.querySelector("input");
    field.id = id;
    for (const each of control.matches("input, select") ? [control] : control.querySelectorAll("input, select")) each.setAttribute("aria-describedby", help.id);
    row.append(labelElement, control, help);
    /** Its help line, plain or saying what's wrong. */
    row.say = (text, wrong) => {
        help.textContent = text;
        help.classList.toggle("text-danger-emphasis", wrong);
    };
    return row;
}

/** A number field. */
function numberField(value, { min, max }) {
    const input = document.createElement("input");
    input.className = "form-control form-control-sm";
    input.type = "number";
    input.min = String(min);
    input.max = String(max);
    input.step = "1";
    input.required = true;
    input.value = String(value);
    return input;
}

/** "7 Days · 10 Downloads": what's been set on an upload, for its settings line. */
function optionsText({ lifetime, downloads }) {
    const { plural } = window.kit.format;
    return `${lifetime.value} ${plural(lifetime.value, lifetime.unit === "days" ? "Day" : "Hour")} · ${downloads} ${plural(downloads, "Download")}`;
}

/** Advanced Options for these uploads, "(Mixed)" where they differ; Apply sets what was changed on every one. */
async function openAdvanced(cards) {
    const { countOf } = window.kit.format;
    const all = cards.map((card) => items.get(card));
    const [first] = all;
    /** Whether the uploads differ in this option. */
    const differ = (of) => all.some(({ options }) => of(options) !== of(first.options));
    const about = document.createElement("p");
    about.className = "kit-dialog-text";
    about.textContent = cards.length > 1 ? `For the ${countOf(cards.length, "upload")} selected.` : first.name;

    const lifetimeValue = numberField(first.options.lifetime.value, { min: 1, max: MOST.days });
    const unit = document.createElement("select");
    unit.className = "form-select form-select-sm";
    unit.setAttribute("aria-label", "Unit");
    for (const [value, label] of [["hours", "Hours"], ["days", "Days"]]) unit.append(new Option(label, value));
    unit.value = first.options.lifetime.unit;
    const group = document.createElement("div");
    group.className = "input-group input-group-sm";
    group.append(lifetimeValue, unit);
    const lifetimeRow = formRow("advanced-lifetime", "File lifetime", group);
    const downloads = numberField(first.options.downloads, { min: 1, max: MOST.downloads });
    const downloadsRow = formRow("advanced-downloads", "Max downloads", downloads);
    // Made once each has its value: a mixed one's is then cleared.
    const mixedUnit = window.kit.ui.mixedField(unit, { mixed: differ((options) => options.lifetime.unit) });
    const mixedLifetime = window.kit.ui.mixedField(lifetimeValue, { mixed: mixedUnit.mixed || differ((options) => options.lifetime.value) });
    const mixedDownloads = window.kit.ui.mixedField(downloads, { mixed: differ((options) => options.downloads) });
    const fallback = window.kit.ui.switchField({
        id: "advanced-fallback",
        label: "Allow Fallback",
        checked: differ((options) => options.fallback) ? "mixed" : first.options.fallback,
        help: {
            on: "If the server can't take an upload, the next one is tried.",
            off: "Each upload goes to its own server only.",
            mixed: "On for some of these uploads.",
        },
    });

    const dialog = window.kit.ui.dialog({
        title: "Advanced Options",
        icon: "tune",
        body: [about, lifetimeRow, downloadsRow, fallback.element],
        actions: [
            { label: "Cancel", value: false, cancel: true },
            { label: "Apply", value: true, variant: "primary" },
        ],
    });

    /** The whole number a field holds, or null. */
    const whole = (input) => (/^\d+$/.test(input.value.trim()) ? Number(input.value) : null);
    // The lifetime is a number and its unit, so another unit needs a number too: the box is "(Mixed)" only beside the unit it had.
    const lifetimesDiffer = mixedLifetime.mixed;
    const unitAtFirst = unit.value;
    const pairLifetime = () => {
        // Even with a number typed: emptied later, it mustn't be "(Mixed)" beside a new unit, which would be dropped.
        if (!lifetimesDiffer || unit.value !== unitAtFirst) mixedLifetime.set(false);
        else if (lifetimeValue.value === "" && !lifetimeValue.validity.badInput) mixedLifetime.set(true);
    };
    unit.addEventListener("change", pairLifetime);
    lifetimeValue.addEventListener("input", pairLifetime);
    /** Each help line says what the server allows, or what's wrong; Apply is off while something is. */
    function check() {
        lifetimeValue.max = String(unit.value === "days" ? MOST.days : MOST.days * 24);
        const life = whole(lifetimeValue);
        const days = life === null ? null : (unit.value === "days" ? life : life / 24);
        const lifeWrong = mixedLifetime.mixed ? null : life === null || life === 0 ? "Enter a lifetime of more than 0." : mixedUnit.mixed ? "Choose a unit." : days > MOST.days ? `Too long: The server keeps files up to ${MOST.days} days.` : null;
        lifetimeRow.say(lifeWrong ?? `The server keeps files up to ${MOST.days} days.`, lifeWrong !== null);
        const n = whole(downloads);
        const downloadsWrong = mixedDownloads.mixed ? null : n === null || n < 1 || n > MOST.downloads ? `Enter a whole number from 1 to ${MOST.downloads}.` : null;
        downloadsRow.say(downloadsWrong ?? `The server allows up to ${MOST.downloads} downloads.`, downloadsWrong !== null);
        dialog.action(true).disabled = lifeWrong !== null || downloadsWrong !== null;
    }
    for (const field of [lifetimeValue, downloads]) field.addEventListener("input", check);
    unit.addEventListener("change", check);
    check();

    if (!await dialog.closed) return;
    // Only what was changed, or was the same on all of them.
    const options = {
        ...(mixedLifetime.mixed ? {} : { lifetime: { value: whole(lifetimeValue), unit: unit.value } }),
        ...(mixedDownloads.mixed ? {} : { downloads: whole(downloads) }),
        ...(fallback.checked === "mixed" ? {} : { fallback: fallback.checked }),
    };
    for (const card of cards) {
        // Gone, if the Queue was emptied from the menu meanwhile.
        const item = items.get(card);
        if (!item) continue;
        item.options = { ...item.options, ...options };
        // A warning on the line stays: it says more than the options do.
        if (typeof item.settings !== "object") item.settings = optionsText(item.options);
        item.draw();
    }
}

// -- Add Server ----------------------------------------------------------------------
//
// kit.ui.dialog() with a required field, from the menu: the kit keeps Add Server
// off while there's no address, and the demo says what's wrong with one it can't use.

async function openAddServer() {
    const address = document.createElement("input");
    address.type = "text";
    address.className = "form-control form-control-sm";
    address.placeholder = "https://drop.example.com";
    address.required = true;
    const row = formRow("server-address", "Server address", address);
    const say = (wrong) => row.say(wrong ?? "Starts with https://, or http:// for a server with no HTTPS.", Boolean(wrong));
    say();
    address.addEventListener("input", () => say());

    const dialog = window.kit.ui.dialog({
        title: "Add Server",
        icon: "dns",
        body: row,
        actions: [
            { label: "Cancel", value: false, cancel: true },
            { label: "Add Server", value: true, variant: "primary", close: false },
        ],
    });
    dialog.action(true).addEventListener("click", () => {
        if (/^https?:\/\/[^\s/]+/i.test(address.value.trim())) dialog.close(true);
        else say("Enter an address such as https://drop.example.com.");
    });
    if (await dialog.closed) window.kit.ui.toast("Server added.", { type: "success" });
}

// -- Choose a Frame -----------------------------------------------------------------
//
// kit.ui.dialog() with room for a picture (wide), as File Converter uses it: the
// focus starts on the slider, not the time box before it, a line beside the
// buttons says how to use it or what's wrong with a time typed, and a toast
// shows over it. The picture is drawn by styles.css, the sun crossing it.

/** The demo's videos have this many frames a second. */
const FRAME_RATE = 25;

/** "1:05.40", and back: null for anything else. */
const timeText = (seconds) => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, "0")}`;
function timeOf(text) {
    const [, minutes = "0", seconds] = /^(?:(\d+):)?(\d{1,2}(?:\.\d{1,2})?)$/.exec(text.trim()) ?? [];
    return seconds === undefined || Number(seconds) >= 60 ? null : Number(minutes) * 60 + Number(seconds);
}

/** Choose one of a video's frames, by the slider or its time. */
async function chooseFrame(item) {
    const picture = document.createElement("div");
    picture.className = "demo-frame";
    picture.setAttribute("role", "img");
    const time = document.createElement("input");
    time.className = "form-control form-control-sm";
    time.id = "frame-time";
    const label = document.createElement("label");
    label.className = "form-label mb-0";
    label.htmlFor = time.id;
    label.textContent = "Time";
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "btn btn-sm btn-secondary";
    copy.textContent = "Copy Time";
    copy.addEventListener("click", () => navigator.clipboard.writeText(time.value).then(() => window.kit.ui.toast("Time copied.", { type: "success" })));
    const row = document.createElement("div");
    row.className = "demo-frame-time";
    row.append(label, time, copy);
    const slider = document.createElement("input");
    slider.type = "range";
    slider.className = "form-range";
    slider.max = String(item.seconds * FRAME_RATE);
    slider.setAttribute("aria-label", "Frame");
    slider.value = String((item.frame ?? 8.4) * FRAME_RATE);

    const dialog = window.kit.ui.dialog({
        title: "Choose a Frame",
        icon: "image",
        wide: true,
        focus: slider,
        note: "",
        body: [picture, row, slider],
        actions: [
            { label: "Cancel", value: false, cancel: true },
            { label: "Use Frame", value: true, variant: "primary" },
        ],
    });
    dialog.element.classList.add("demo-frame-dialog");
    time.setAttribute("aria-describedby", dialog.note.element.id);

    /** Draw the frame the slider is on. */
    function draw() {
        const at = Number(slider.value) / FRAME_RATE;
        picture.style.setProperty("--at", String(at / item.seconds));
        picture.setAttribute("aria-label", `${item.name} at ${timeText(at)}`);
        slider.setAttribute("aria-valuetext", timeText(at));
        time.value = timeText(at);
        check();
    }
    function check() {
        const at = timeOf(time.value);
        const wrong = at === null || at > item.seconds;
        dialog.note.set(wrong ? `Enter a time up to ${timeText(item.seconds)}.` : "The arrow keys move one frame at a time.", { wrong });
        dialog.action(true).disabled = wrong;
        return wrong ? null : at;
    }
    slider.addEventListener("input", draw);
    time.addEventListener("input", check);
    time.addEventListener("change", () => {
        const at = check();
        if (at === null) return;
        slider.value = String(Math.round(at * FRAME_RATE));
        draw();
    });
    draw();

    if (await dialog.closed) item.frame = Number(slider.value) / FRAME_RATE;
}

/** The Controls' stepped slider: how many files are worked on at once. */
function fillControls() {
    const { countOf } = window.kit.format;
    const slider = window.kit.ui.stepSlider({
        id: "files-at-once",
        label: "Files at once",
        min: 1,
        max: 6,
        value: 3,
        valueText: (n) => countOf(n, "file"),
        help: (n) => (n === 1 ? "One file at a time. The rest wait their turn." : `Up to ${n} files at once. The rest wait their turn.`),
    });
    $("sample-steps").replaceWith(slider.element);
}

// -- The bottom bar ---------------------------------------------------------------
//
// One item, hidden until a test shows the bar (shell.statusBar.show(true)): how
// the Overview's checks went, with a panel listing each and Check Again.

/** The Overview's checks: each row's name, and the cell its result is in (the theme isn't one). */
const CHECKS = [
    ["Shared Bridge", "kit-api"],
    ["App Bridge", "electron-api"],
    ["Sandboxed", "sandboxed"],
    ["Page Library", "kit-js"],
    ["Kit Styles", "kit-css"],
];

/** A check that failed says so: "Missing", "No", or "Failed: …". */
const FAILED = /^(Missing|No|Failed)\b/;

/** Run the Overview's checks, each into its row. */
function runChecks() {
    return Promise.all([
        show("kit-api", async () => (window.kitAPI ? `App version ${await window.kitAPI.getVersion()}` : "Missing")),
        show("electron-api", async () => (window.electronAPI ? `Electron ${await window.electronAPI.getElectronVersion()}` : "Missing")),
        show("sandboxed", () => (window.electronAPI?.sandboxed ? "Yes" : "No")),
        show("kit-js", () => (window.kit ? "Loaded" : "Missing")),
        // A token only kit.css sets.
        show("kit-css", () => (getComputedStyle(document.documentElement).getPropertyValue("--radius-card").trim() === "8px" ? "Loaded" : "Missing")),
    ]);
}

/** The bar's item and its panel, filled with the demo's own elements. */
function fillStatusBar(shell) {
    const item = shell.statusBar.item("checks");
    const barLine = window.kit.ui.statusLine({ text: "Checking…", tone: "running" });
    const headLine = window.kit.ui.statusLine({ text: "Checking…", tone: "running" });
    headLine.element.classList.add("demo-panel-head");
    item.button.append(barLine.element);

    const facts = document.createElement("dl");
    facts.className = "demo-facts";
    const again = document.createElement("button");
    again.type = "button";
    again.className = "btn btn-sm btn-outline-secondary";
    again.textContent = "Check Again";
    const overview = document.createElement("button");
    overview.type = "button";
    overview.className = "btn btn-sm btn-outline-secondary";
    overview.textContent = "Show Overview";
    const actions = document.createElement("div");
    actions.className = "demo-panel-actions";
    actions.append(again, overview);
    item.panel.append(headLine.element, facts, actions);

    /** Draw the item and its panel from the Overview's rows. */
    function draw() {
        const failed = CHECKS.filter(([, id]) => FAILED.test($(id).textContent)).length;
        const state = failed === 0
            ? { text: "All Checks Passed", tone: "success", title: "Every check on the Overview passed." }
            : { text: failed === 1 ? "1 Check Failed" : `${failed} Checks Failed`, tone: "danger", title: "The Overview says which." };
        barLine.set(state);
        headLine.set(state);
        facts.replaceChildren(...CHECKS.flatMap(([name, id]) => {
            const term = document.createElement("dt");
            term.textContent = name;
            const value = document.createElement("dd");
            // A bridge that's there is "Present": its version changes with each update of the demo's Electron.
            const result = $(id).textContent;
            value.textContent = !FAILED.test(result) && id.endsWith("-api") ? "Present" : result;
            return [term, value];
        }));
    }

    again.addEventListener("click", () => {
        const restore = window.kit.ui.busy(again, "Checking…");
        barLine.set({ text: "Checking…", tone: "running" });
        headLine.set({ text: "Checking…", tone: "running" });
        // A moment, as a real check would take.
        setTimeout(() => runChecks().then(() => {
            restore();
            draw();
        }), 700);
    });
    overview.addEventListener("click", () => {
        item.close();
        shell.showView("overview");
    });
    return draw;
}

// The files the demo is opened with, kept for the tests (it shows none).
window.filesOpened = [];
window.kitAPI?.onFilesOpened((paths) => window.filesOpened.push(paths));

async function init() {
    showTheme();
    fillControls();
    fillQueue();
    const shell = window.kit.ui.mountShell({
        title: "electron-kit Demo",
        sections: [
            { view: "overview", label: "Overview", icon: "dashboard", element: $("overview-view") },
            { view: "controls", label: "Controls", icon: "tune", element: $("controls-view") },
            { view: "queue", label: "Queue", icon: "view_module", element: $("queue-view") },
        ],
        toolbar: $("toolbar"),
        settingsTabs: [{ id: "general", label: "General", render: renderGeneral }],
        credits: { logo: "assets/logo.svg" },
        // What the demo is busy with, asked before Restart Now: never anything, unless a test says so.
        busy: () => window.demoBusy ?? null,
        statusBar: { items: [{ id: "checks", label: "Checks", live: true, panel: { label: "Check Details", width: 360 } }] },
    });
    // For the tests, which show the bar.
    window.demoShell = shell;
    const drawChecks = fillStatusBar(shell);

    await Promise.all([
        shell.ready,
        window.kitAPI.getSettings().then(applySettings),
        runChecks(),
    ]);
    drawChecks();

    $("open-isolated").addEventListener("click", () => window.electronAPI.openIsolatedWindow());
    window.electronAPI.onEmptyQueue(emptyQueue);
    window.electronAPI.onAddServer(openAddServer);
    document.body.dataset.ready = "true";
}

init();
