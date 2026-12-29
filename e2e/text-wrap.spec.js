"use strict";

// Text that wraps, in real Electron: none of the kit's leaves one word alone on
// its last line, at any of the widths and lengths tried here. A text box keeps
// Chromium's own wrapping, so its lines don't move as they're typed.

const { test, expect } = require("./helpers/demo");

test("wrapped text doesn't leave one word alone on its last line", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.emulateMedia({ reducedMotion: "reduce" });
    const found = await main.evaluate(() => {
        /** How many words are on each line. */
        const lines = (element) => {
            const node = element.firstChild;
            const out = [];
            let bottom = null;
            for (const word of node.data.matchAll(/\S+/g)) {
                const range = document.createRange();
                range.setStart(node, word.index);
                range.setEnd(node, word.index + word[0].length);
                const at = range.getBoundingClientRect().bottom;
                if (bottom !== null && Math.abs(at - bottom) < 4) out[out.length - 1]++;
                else out.push(1);
                bottom = at;
            }
            return out;
        };
        const words = "The installer is still running so the files that it left behind could not be moved to the new folder until it closes and the app opens again".split(" ");
        const host = document.createElement("div");
        document.getElementById("overview-view").append(host);
        const plain = (className) => (text, width) => {
            const element = Object.assign(document.createElement("div"), { className, textContent: text });
            element.style.width = `${width}px`;
            host.append(element);
            return { element, remove: () => element.remove() };
        };
        const parts = {
            "a toast": (text, width) => {
                const { element } = window.kit.ui.toast(text, { timeout: 0 });
                element.style.width = `${width}px`;
                return { element: element.querySelector(".toast-body"), remove: () => element.remove() };
            },
            "a prompt's text": plain("kit-dialog-text"),
            "a prompt's detail": plain("kit-dialog-detail"),
            "a dialog's note": plain("kit-dialog-note"),
            "a help line": plain("form-text"),
            "a drop zone's label": plain("kit-drop-label"),
            "an app's own text": plain(""),
        };
        const alone = [];
        const wrapped = {};
        for (const [name, make] of Object.entries(parts)) {
            wrapped[name] = 0;
            for (let count = 6; count <= words.length; count++) {
                for (const width of [260, 330, 410, 520, 640]) {
                    const { element, remove } = make(`${words.slice(0, count).join(" ")}.`, width);
                    const on = lines(element);
                    if (on.length > 1) wrapped[name]++;
                    if (on.length > 1 && on.at(-1) === 1) alone.push(`${name}, ${width}px: "${words[count - 1]}."`);
                    remove();
                }
            }
        }
        host.remove();
        return { alone, wrapped };
    });
    expect(found.alone).toEqual([]);
    for (const [name, count] of Object.entries(found.wrapped)) expect(count, `${name} wrapped`).toBeGreaterThan(20);
});

test("a toast's button may be alone on the last line: no word of the message is, nor brought down to join it", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.emulateMedia({ reducedMotion: "reduce" });
    const found = await main.evaluate(() => {
        const words = "Added twelve files and skipped three more that are already in the list or that this version of the app can't open".split(" ");
        const bottomOf = (node, from, to) => {
            const range = document.createRange();
            range.setStart(node, from);
            range.setEnd(node, to);
            return range.getBoundingClientRect().bottom;
        };
        const out = { lone: [], moved: [], own: 0, beside: 0, wrapped: 0 };
        for (let count = 3; count <= words.length; count++) {
            for (const width of [260, 330, 410, 520, 640]) {
                const text = `${words.slice(0, count).join(" ")}.`;
                const place = `${width}px: "${text}"`;
                const show = (options) => {
                    const { element } = window.kit.ui.toast(text, { timeout: 0, ...options });
                    element.style.width = `${width}px`;
                    return element;
                };
                const toast = show({ action: { label: "Hide", items: () => [] } });
                const button = toast.querySelector(".toast-action");
                // The message's words by line, the button left out.
                const rows = [];
                const walker = document.createTreeWalker(toast.querySelector(".toast-body"), NodeFilter.SHOW_TEXT);
                while (walker.nextNode()) {
                    if (button.contains(walker.currentNode)) continue;
                    for (const word of walker.currentNode.data.matchAll(/\S+/g)) {
                        const bottom = bottomOf(walker.currentNode, word.index, word.index + word[0].length);
                        if (rows.length && Math.abs(rows.at(-1).bottom - bottom) < 4) rows.at(-1).words++;
                        else rows.push({ bottom, words: 1 });
                    }
                }
                if (rows.length > 1) out.wrapped++;
                if (rows.length > 1 && rows.at(-1).words === 1) out.lone.push(place);
                if (Math.abs(bottomOf(button.firstChild, 0, 4) - rows.at(-1).bottom) < 4) out.beside++;
                else out.own++;
                // The message takes as many lines as it does with no button.
                const plain = show({});
                const body = plain.querySelector(".toast-body");
                const lines = Math.round(body.clientHeight / parseFloat(getComputedStyle(body).lineHeight));
                if (rows.length !== lines) out.moved.push(`${place}: ${rows.length} lines, not ${lines}`);
                toast.remove();
                plain.remove();
            }
        }
        return out;
    });
    expect(found.lone).toEqual([]);
    expect(found.moved).toEqual([]);
    // Each happened: a wrapped message, the button on its last line, and the button on a line of its own.
    for (const kind of ["wrapped", "beside", "own"]) expect(found[kind], kind).toBeGreaterThan(3);
});

test("a toast's message with a button stays inside its toast, however long its last two words are", async ({ demo }) => {
    const main = await demo.mainWindow();
    const found = await main.evaluate(() => {
        const out = [];
        for (const text of [
            "Saved files.",
            "The app has no internationalisation supported",
            "Skipped a-long-file-name-from-the-camera-2026-12-29.mp4",
            "The app could not open a-long-file-name-from-the-camera-2026-12-29.mp4",
            "ファイルを開くことができませんでした もう一度お試しください。",
            "もう一度 ファイルを開くことができませんでした もう一度お試しください。",
        ]) {
            for (const width of [240, 330, 480, 600]) {
                const { element } = window.kit.ui.toast(text, { timeout: 0, action: { label: "Hide", items: () => [] } });
                element.style.width = `${width}px`;
                const body = element.querySelector(".toast-body");
                const range = document.createRange();
                range.selectNodeContents(body);
                const lines = [...range.getClientRects()].filter((line) => line.width > 0);
                const toast = element.getBoundingClientRect();
                const place = `${width}px: "${text}"`;
                if (body.textContent !== `${text} Hide`) out.push(`${place} says "${body.textContent}"`);
                if (Math.min(...lines.map((line) => line.top)) < toast.top) out.push(`${place} is above its toast`);
                if (Math.max(...lines.map((line) => line.bottom)) > toast.bottom) out.push(`${place} is below its toast`);
                if (element.querySelector(".toast-close").getBoundingClientRect().right > toast.right) out.push(`${place} pushes its close button out`);
                element.remove();
            }
        }
        return out;
    });
    expect(found).toEqual([]);
});

test("a text box keeps its own wrapping", async ({ demo }) => {
    const main = await demo.mainWindow();
    const styles = await main.evaluate(() => ["textarea", "div"].map((tag) => {
        const element = document.createElement(tag);
        if (tag === "div") element.contentEditable = "true";
        document.body.append(element);
        const style = getComputedStyle(element).textWrapStyle;
        element.remove();
        return style;
    }));
    expect(styles).toEqual(["auto", "auto"]);
});
