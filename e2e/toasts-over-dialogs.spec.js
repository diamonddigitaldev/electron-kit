"use strict";

// Toasts over the kit's dialogs, prompts and forms alike, in real Electron:
// one shows over an open dialog, where it can be pressed and read out; one
// already showing as a dialog opens or closes stays as it is, the same
// element, and isn't read out again; and the toasts' host is always back in
// its place once the dialog has gone, whichever way it closed. Then a
// prompt's text, which leaves the page as it closes.

const { test, expect } = require("./helpers/demo");

/** Open a form from the page, on window.form, or ask a prompt, its answer on window.answer. */
const openForm = (page) => page.evaluate(() => {
    const field = document.createElement("input");
    field.setAttribute("aria-label", "Name");
    window.form = window.kit.ui.dialog({ title: "A Form", icon: "tune", body: field, actions: [{ label: "Done", value: true, variant: "primary" }] });
});
const ask = (page, options = {}) => page.evaluate((options) => {
    window.answer = undefined;
    window.kit.ui.confirm({ title: "Remove Will?", body: "Will can't sign in again.", ...options }).then((answer) => {
        window.answer = answer;
    });
}, options);

/** Show a toast that stays, kept on window.toasts. */
const toast = (page, message, type = "info") => page.evaluate(([message, type]) => {
    (window.toasts ??= []).push(window.kit.ui.toast(message, { type, timeout: 0 }));
}, [message, type]);

/** Which dialog the toasts' host is in: "page" for none. */
const hostIn = (page) => page.evaluate(() => document.getElementById("toast-host").closest("dialog")?.querySelector("h2").innerText.split("\n").pop() ?? "page");

/** How a toast is read out: its role, its own aria-live, and its region's. */
const spoken = (page, i = 0) => page.evaluate((i) => {
    const { element } = window.toasts[i];
    return [element.getAttribute("role"), element.getAttribute("aria-live"), element.parentElement.getAttribute("aria-live")];
}, i);

/** What's on top at the middle of an element: whether it's that element's own. */
const onTop = (locator) => locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
});

for (const [kind, open, title] of [["form", openForm, "A Form"], ["prompt", ask, "Remove Will?"]]) {
    test(`a toast shows over an open ${kind}, where it can be pressed and read out`, async ({ demo }) => {
        const main = await demo.mainWindow();
        await open(main);
        const dialog = main.locator("dialog[open]");
        await expect.poll(() => hostIn(main)).toBe(title);
        await toast(main, "Link copied.");
        const note = dialog.getByText("Link copied.");
        await expect(note).toBeVisible();
        expect(await spoken(main)).toEqual([null, null, "polite"]);
        // Where a toast always is, over the page as much as over the dialog.
        await expect.poll(() => main.locator("#toast-host").evaluate((host) => {
            const { top, left, right } = host.getBoundingClientRect();
            return [top, Math.round(left + right - innerWidth)];
        })).toEqual([60, 0]);
        expect(await onTop(main.locator(".toast-note"))).toBe(true);
        await main.getByRole("button", { name: "Dismiss" }).click();
        await expect(main.locator(".toast-note")).toHaveCount(0);
        // Pressing it answered nothing.
        await expect(dialog).toBeVisible();
        await main.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        expect(await hostIn(main)).toBe("page");
    });

    test(`a toast already showing as a ${kind} opens and closes stays the same one, and isn't read out again`, async ({ demo }) => {
        const main = await demo.mainWindow();
        await toast(main, "The disk is nearly full.", "danger");
        await main.evaluate(() => {
            const { element } = window.toasts[0];
            window.restarts = -1;
            element.addEventListener("animationstart", () => window.restarts++);
        });
        await main.waitForTimeout(400);
        expect(await spoken(main)).toEqual(["alert", null, "polite"]);
        await open(main);
        await expect.poll(() => hostIn(main)).toBe(title);
        const note = main.locator(".toast-note");
        await expect(note).toHaveCount(1);
        expect(await onTop(note)).toBe(true);
        expect(await spoken(main)).toEqual([null, "off", "polite"]);
        // One that comes now is read out, and not again as the dialog closes.
        await toast(main, "Number copied.");
        await main.waitForTimeout(300);
        expect(await spoken(main, 1)).toEqual([null, null, "polite"]);
        await main.keyboard.press("Escape");
        await expect(main.locator("dialog[open]")).toHaveCount(0);
        expect(await hostIn(main)).toBe("page");
        await expect(note).toHaveCount(2);
        expect(await spoken(main, 1)).toEqual([null, "off", "polite"]);
        expect(await main.evaluate(() => [window.toasts.every(({ element }) => element.isConnected), window.restarts])).toEqual([true, 0]);
    });
}

test("a toast that comes as a dialog opens is read out once it's in reach, and so is one that comes as it closes", async ({ demo }) => {
    const main = await demo.mainWindow();
    await openForm(main);
    await main.evaluate(() => {
        window.toasts = [window.kit.ui.toast("Opening.", { type: "danger", timeout: 0 })];
    });
    await expect.poll(() => hostIn(main)).toBe("A Form");
    expect(await spoken(main)).toEqual(["alert", null, "polite"]);
    await main.waitForTimeout(300);
    // Shown and closed in one go: it can't have been read yet.
    await main.evaluate(() => {
        window.toasts.push(window.kit.ui.toast("Closing.", { timeout: 0 }));
        window.form.close(true);
    });
    // Once it has closed, not once it isn't open: Chromium sends a dialog's close event about a frame after its open
    // attribute goes, and the toasts show on that event.
    await main.evaluate(() => window.form.closed);
    await expect(main.locator("dialog[open]")).toHaveCount(0);
    expect(await hostIn(main)).toBe("page");
    expect(await spoken(main, 0)).toEqual([null, "off", "polite"]);
    expect(await spoken(main, 1)).toEqual([null, null, "polite"]);
});

test("a toast that comes while a dialog fades out is read out once it's in reach, on the page or in the next dialog", async ({ demo }) => {
    const main = await demo.mainWindow();
    // Each toast put in the live region, and whether it could be read out as it was.
    await main.evaluate(() => {
        window.reads = [];
        new MutationObserver((records) => {
            for (const { addedNodes, target } of records) {
                for (const note of addedNodes) {
                    if (!note.classList?.contains("toast-note")) continue;
                    const modal = document.querySelector("dialog:modal");
                    window.reads.push([note.querySelector(".toast-body").innerText, !modal || (modal.contains(target) && !modal.classList.contains("leaving"))]);
                }
            }
        }).observe(document.body, { childList: true, subtree: true });
    });
    const closeWithToast = (message) => main.evaluate((message) => {
        window.form.close(true);
        (window.toasts ??= []).push(window.kit.ui.toast(message, { type: "danger", timeout: 0 }));
    }, message);
    await openForm(main);
    await expect.poll(() => hostIn(main)).toBe("A Form");
    await closeWithToast("Saved.");
    await expect(main.locator("dialog[open]")).toHaveCount(0);
    await expect.poll(() => main.evaluate(() => window.reads)).toEqual([["Saved.", true]]);

    // With a prompt waiting its turn, it's read in there.
    await main.waitForTimeout(300);
    await openForm(main);
    await ask(main);
    await expect.poll(() => hostIn(main)).toBe("A Form");
    await closeWithToast("Sent.");
    await expect.poll(() => hostIn(main)).toBe("Remove Will?");
    expect(await spoken(main, 1)).toEqual(["alert", null, "polite"]);
    expect(await main.evaluate(() => window.reads.at(-1))).toEqual(["Sent.", true]);
    expect(await main.evaluate(() => window.reads.filter(([text]) => text === "Saved.").length)).toBe(1);
    // In the order they came. One dismissed before it could show never does.
    await main.evaluate(() => {
        window.kit.ui.toast("Dismissed as it closed.").close();
        document.querySelector("dialog[open] .btn-close").click();
        window.kit.ui.toast("Never.").close();
        window.kit.ui.toast("Last.", { timeout: 0 });
    });
    await expect(main.locator("dialog[open]")).toHaveCount(0);
    await expect(main.locator(".toast-body")).toHaveText(["Saved.", "Sent.", "Last."]);
});

test("a toast that waits for a dialog to open or close has its whole time once it shows", async ({ demo }) => {
    const main = await demo.mainWindow();
    // How long each toast was in the page.
    await main.evaluate(() => {
        const shown = new Map();
        window.stayed = {};
        new MutationObserver((records) => {
            for (const { addedNodes, removedNodes } of records) {
                for (const note of addedNodes) if (note.classList?.contains("toast-note")) shown.set(note, performance.now());
                for (const note of removedNodes) {
                    if (note.classList?.contains("toast-note")) window.stayed[note.querySelector(".toast-body").innerText] = performance.now() - shown.get(note);
                }
            }
        }).observe(document.body, { childList: true, subtree: true });
    });
    /** Hold the form open or closing for longer than the toast's time: as a minimised window does, for as long as it is. */
    const slow = (kind) => main.addStyleTag({ content: `dialog.kit-dialog${kind === "closing" ? ".leaving" : ""} { ${kind === "closing" ? "transition-duration" : "animation-duration"}: 900ms !important; }` });
    const opening = await slow("opening");
    await openForm(main);
    await main.evaluate(() => void window.kit.ui.toast("Opening.", { timeout: 400 }));
    await expect.poll(() => main.evaluate(() => window.stayed["Opening."] ?? 0)).toBeGreaterThanOrEqual(390);
    await opening.evaluate((element) => element.remove());

    const closing = await slow("closing");
    await main.evaluate(() => {
        window.form.close(true);
        window.kit.ui.toast("Closing.", { timeout: 400 });
    });
    await expect.poll(() => main.evaluate(() => window.stayed["Closing."] ?? 0)).toBeGreaterThanOrEqual(390);
    await closing.evaluate((element) => element.remove());
});

test("a form the app takes out of the page as it opens doesn't hold the toasts back for good", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.evaluate(async () => {
        const form = window.kit.ui.dialog({ title: "A Form", icon: "tune", body: document.createElement("p"), actions: [{ label: "Done", value: true }] });
        while (!form.element.isConnected) await new Promise(requestAnimationFrame);
        window.kit.ui.toast("Saved.", { timeout: 0 });
        form.element.remove();
    });
    await expect(main.locator(".toast-body")).toHaveText(["Saved."]);
});

test("an open form or prompt the app takes out of the page counts as cancelled: the toasts stay, and the next one opens", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.evaluate(() => {
        const host = Object.assign(document.createElement("div"), { id: "toast-host", className: "toast-host" });
        host.setAttribute("aria-live", "polite");
        document.body.prepend(host);
    });
    await toast(main, "Still here.");
    await main.waitForTimeout(300);
    /** Take the open dialog's element out, with a toast straight after it, and say where the toasts are by then. */
    const remove = (message) => main.evaluate((message) => {
        document.querySelector("dialog[open]").remove();
        window.toasts.push(window.kit.ui.toast(message, { timeout: 0 }));
        return [document.querySelectorAll("#toast-host").length, document.body.firstElementChild.id];
    }, message);
    const bodies = main.locator(".toast-body");
    const controls = main.getByRole("button", { name: "Controls" });

    await controls.focus();
    await openForm(main);
    await expect.poll(() => hostIn(main)).toBe("A Form");
    await main.evaluate(() => window.form.element.remove());
    await main.evaluate(() => window.form.closed);
    await expect(controls).toBeFocused();

    await openForm(main);
    await ask(main);
    await expect.poll(() => hostIn(main)).toBe("A Form");
    expect(await remove("After the form.")).toEqual([1, "toast-host"]);
    expect(await main.evaluate(() => window.form.closed)).toBe(false);

    // The prompt that waited behind it. Its element is used again, so it has to come back.
    await expect.poll(() => hostIn(main)).toBe("Remove Will?");
    await expect(bodies).toHaveText(["Still here.", "After the form."]);
    expect(await onTop(main.locator(".toast-note").first())).toBe(true);
    // One read out already isn't read out again.
    expect(await spoken(main, 0)).toEqual([null, "off", "polite"]);
    expect(await remove("After the prompt.")).toEqual([1, "toast-host"]);
    await expect.poll(() => main.evaluate(() => window.answer)).toBe(false);
    await expect(bodies).toHaveText(["Still here.", "After the form.", "After the prompt."]);

    await ask(main);
    await expect.poll(() => hostIn(main)).toBe("Remove Will?");
    await main.getByRole("button", { name: "Confirm" }).click();
    await expect.poll(() => main.evaluate(() => window.answer)).toBe(true);

    // Taken out as it fades, it keeps the answer it was given.
    await openForm(main);
    await expect.poll(() => hostIn(main)).toBe("A Form");
    // At once, not a second later when a fade that never ends is given up on.
    expect(await main.evaluate(async () => {
        const start = performance.now();
        window.form.close(true);
        window.form.element.remove();
        return [await window.form.closed, performance.now() - start < 500];
    })).toEqual([true, true]);
    await expect(main.locator("dialog[open]")).toHaveCount(0);
    await expect(bodies).toHaveCount(3);

    // Taken out and put back, it's no longer over the page, so that's a cancel too.
    await openForm(main);
    await expect.poll(() => hostIn(main)).toBe("A Form");
    expect(await main.evaluate(() => {
        const { element, closed } = window.form;
        element.remove();
        document.body.append(element);
        return closed;
    })).toBe(false);
    expect(await hostIn(main)).toBe("page");
    await expect(main.locator("dialog[open]")).toHaveCount(0);
    await main.locator(".toast-close").first().click();
    await expect(bodies).toHaveCount(2);
});

test("the toasts still show if what held them leaves the page while a prompt is open", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.evaluate(() => {
        window.holder = document.createElement("div");
        window.holder.append(Object.assign(document.createElement("div"), { id: "toast-host", className: "toast-host" }));
        document.body.append(window.holder);
    });
    await ask(main);
    await expect.poll(() => hostIn(main)).toBe("Remove Will?");
    await main.evaluate(() => window.holder.remove());
    await main.keyboard.press("Escape");
    await expect.poll(() => main.evaluate(() => window.answer)).toBe(false);
    await toast(main, "Still seen.");
    await expect(main.getByText("Still seen.")).toBeVisible();
});

test("a drag from a toast to the backdrop doesn't answer a prompt; a click there does", async ({ demo }) => {
    const main = await demo.mainWindow();
    await ask(main);
    await expect.poll(() => hostIn(main)).toBe("Remove Will?");
    await toast(main, "Link copied.");
    const note = await main.locator(".toast-note").boundingBox();
    await main.mouse.move(note.x + 60, note.y + note.height / 2);
    await main.mouse.down();
    await main.mouse.move(note.x + 60, note.y + note.height + 40, { steps: 4 });
    await main.mouse.up();
    await main.waitForTimeout(400);
    await expect(main.getByRole("alertdialog")).toBeVisible();
    await main.mouse.click(note.x + 60, note.y + note.height + 40);
    await expect(main.getByRole("alertdialog")).toHaveCount(0);
    await expect.poll(() => main.evaluate(() => window.answer)).toBe(false);
});

test("the toasts go back where they were from every way a dialog closes, and go into the next in line", async ({ demo }) => {
    const main = await demo.mainWindow();
    // The page's own host, not at the end of the body.
    await main.evaluate(() => {
        const host = document.createElement("div");
        host.id = "toast-host";
        host.className = "toast-host";
        host.setAttribute("aria-live", "polite");
        document.body.prepend(host);
    });
    const home = () => main.evaluate(() => document.body.firstElementChild.id);
    await toast(main, "Still here.");
    // A form, with a prompt waiting its turn behind it.
    await openForm(main);
    await ask(main);
    await expect.poll(() => hostIn(main)).toBe("A Form");
    await main.getByRole("button", { name: "Done" }).click();
    await expect.poll(() => hostIn(main)).toBe("Remove Will?");
    // Closed by its own close(), with no fade.
    await main.evaluate(() => document.querySelector("dialog[open]").close());
    await expect.poll(home).toBe("toast-host");
    // Closed before it had finished opening.
    await main.evaluate(() => {
        const form = window.kit.ui.dialog({ title: "A Form", icon: "tune", body: document.createElement("p"), actions: [{ label: "Done", value: true }] });
        return new Promise((resolve) => setTimeout(resolve)).then(() => form.close(true));
    });
    await expect(main.locator("dialog[open]")).toHaveCount(0);
    expect(await home()).toBe("toast-host");
    await main.waitForTimeout(400);
    expect(await home()).toBe("toast-host");
    await expect(main.locator(".toast-note")).toHaveCount(1);
});

test("nothing a prompt said is left in the page once it closes, though it stays put while the prompt fades", async ({ demo }) => {
    const main = await demo.mainWindow();
    await ask(main, { detail: "Will's uploads stay.", confirmLabel: "Remove Will", variant: "danger" });
    await expect(main.getByRole("alertdialog", { name: "Remove Will?" })).toBeVisible();
    // A second prompt waits behind it, and shows its own text.
    await main.evaluate(() => {
        window.kit.ui.confirm({ title: "Another?", body: "The next one.", choices: [{ value: "a", label: "Skip" }, { value: "b", label: "Keep" }], applyToAll: "For Every One" });
    });
    const leaving = await main.evaluate(() => {
        const dialog = document.querySelector("dialog[open]");
        dialog.querySelector(".kit-dialog-footer .btn-danger").click();
        return [dialog.className, dialog.innerText];
    });
    expect(leaving[0]).toContain("leaving");
    for (const text of ["Remove Will?", "Will can't sign in again.", "Will's uploads stay."]) expect(leaving[1]).toContain(text);
    const next = main.getByRole("alertdialog", { name: "Another?" });
    await expect(next).toBeVisible();
    await expect(next).toHaveAccessibleDescription("The next one.");
    await expect(next.getByRole("checkbox", { name: "For Every One" })).toBeVisible();
    expect(await main.evaluate(() => window.answer)).toBe(true);
    expect(await main.evaluate(() => document.body.textContent.includes("Will"))).toBe(false);
    await next.getByRole("button", { name: "Keep" }).click();
    await expect(next).toHaveCount(0);
    await expect.poll(() => main.evaluate(() => ["Another?", "The next one.", "For Every One", "Skip", "Keep"].filter((text) => document.body.textContent.includes(text)))).toEqual([]);
});
