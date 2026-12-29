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
