"use strict";

// A form dialog's primary button (kit.ui.dialog()) is off while a field marked
// required is empty, in real Electron: what counts as empty, what it follows
// while the form is open, and how it sits beside the app's own disabled and
// kit.ui.busy(). Then the demo's two forms with required fields.

const { test, expect } = require("./helpers/demo");

/**
 * Open a form from the page with this HTML as its body, as window.form, its
 * presses counted in window.presses. The test's own markup, never data.
 */
async function open(page, html, { disabled = false, actions = [{ label: "Cancel", value: false, cancel: true }, { label: "Save", value: true, variant: "primary", close: false }] } = {}) {
    await page.evaluate(({ html, disabled, actions }) => {
        const body = document.createElement("div");
        body.innerHTML = html;
        window.presses = 0;
        window.form = window.kit.ui.dialog({ title: "A Form", icon: "tune", body, actions });
        window.save = actions.some(({ value }) => value === true) ? window.form.action(true) : null;
        window.save?.addEventListener("click", () => window.presses++);
        if (disabled) window.save.disabled = true;
        window.field = body.querySelector("#f");
    }, { html, disabled, actions });
    await expect(page.getByRole("dialog", { name: "A Form" })).toBeVisible();
}

/** Close it, and wait until it's gone. */
async function close(page) {
    await page.evaluate(() => window.form.close(false));
    await expect(page.locator("dialog.kit-form-dialog")).toHaveCount(0);
}

const saveButton = (page) => page.getByRole("button", { name: "Save", exact: true });

/** Change something in the page as an app's code would, with no event. */
const change = (page, code) => page.evaluate(code);

test("the primary button is off while a required field is empty or only spaces, and Enter does nothing", async ({ demo }) => {
    const main = await demo.mainWindow();
    await open(main, `<label for="f">Name</label><input id="f" class="form-control" required><label for="g">Note</label><input id="g" class="form-control">`);
    const field = main.getByRole("textbox", { name: "Name" });
    const save = saveButton(main);
    await expect(field).toBeFocused();
    await expect(save).toBeDisabled();
    await field.press("Enter");
    // From the field that isn't required too.
    await main.getByRole("textbox", { name: "Note" }).press("Enter");
    await field.pressSequentially("   ");
    await expect(save).toBeDisabled();
    await field.press("Enter");
    expect(await main.evaluate(() => window.presses)).toBe(0);

    await field.pressSequentially("a");
    await expect(save).toBeEnabled();
    await field.press("Enter");
    await save.click();
    expect(await main.evaluate(() => window.presses)).toBe(2);
    await field.fill("");
    await expect(save).toBeDisabled();
    // Cancel is never held.
    await main.getByRole("button", { name: "Cancel" }).click();
    await expect(main.getByRole("dialog")).toHaveCount(0);
    expect(await main.evaluate(() => window.form.closed)).toBe(false);
});

test("it's right as the form opens: before the first frame, and for where the focus starts", async ({ demo }) => {
    const main = await demo.mainWindow();
    // No field can take the focus, and the button is off, so it starts on Cancel.
    const opened = await main.evaluate(async () => {
        const folder = document.createElement("input");
        folder.type = "checkbox";
        folder.required = true;
        folder.tabIndex = -1;
        folder.focus = () => {};
        const form = window.kit.ui.dialog({ title: "A Form", icon: "tune", body: folder, actions: [{ label: "Cancel", value: false, cancel: true }, { label: "Save", value: true, variant: "primary" }] });
        await new Promise((resolve) => {
            new MutationObserver((_, observer) => {
                if (!form.element.open) return;
                observer.disconnect();
                resolve();
            }).observe(document, { subtree: true, childList: true, attributes: true });
        });
        const seen = { off: form.action(true).matches(":disabled"), focus: document.activeElement.textContent };
        form.close(false);
        return seen;
    });
    expect(opened).toEqual({ off: true, focus: "Cancel" });
});

test("what counts as empty, for each kind of field", async ({ demo }) => {
    const main = await demo.mainWindow();
    /** [what it is, its HTML, whether the button is off as it opens, code that changes it, whether it's off then] */
    const kinds = [
        ["a text area", `<textarea id="f" required> \n </textarea>`, true, () => { window.field.value = "x"; }, false],
        ["a number", `<input id="f" type="number" required>`, true, () => { window.field.value = "0"; }, false],
        ["a wrong number", `<input id="f" type="number" max="5" value="9" required>`, false, () => { window.field.value = ""; }, true],
        ["a wrong email", `<input id="f" type="email" value="nobody" required>`, false, () => { window.field.value = ""; }, true],
        ["a custom error on a filled field", `<input id="f" value="x" required>`, false, () => { window.field.setCustomValidity("No."); }, false],
        ["a select on its empty option", `<select id="f" required><option value="">Choose</option><option>A</option></select>`, true, () => { window.field.value = "A"; }, false],
        ["a select chosen by index", `<select id="f" required><option value="">Choose</option><option>A</option></select>`, true, () => { window.field.selectedIndex = 1; }, false],
        ["a tick box", `<input id="f" type="checkbox" required>`, true, () => { window.field.checked = true; }, false],
        ["a half-ticked box", `<input id="f" type="checkbox" required>`, true, () => { window.field.indeterminate = true; }, false],
        ["radio buttons", `<input id="f" type="radio" name="r" value="" required><input id="g" type="radio" name="r" value="b">`, true, () => { document.getElementById("g").checked = true; }, false],
        ["a file", `<input id="f" type="file" required>`, true, () => {
            const files = new DataTransfer();
            files.items.add(new File(["x"], "x.txt"));
            window.field.files = files.files;
        }, false],
        ["a date", `<input id="f" type="date" required>`, true, () => { window.field.value = "2026-01-01"; }, false],
        ["a read-only field", `<input id="f" readonly required>`, true, () => { window.field.value = "C:/Videos"; }, false],
        ["something that isn't a field", `<div id="f" required></div>`, false, () => {}, false],
        ["a (Mixed) box", `<input id="f" type="number" value="1" required>`, false, () => { window.mixed = window.kit.ui.mixedField(window.field); }, false],
        ["a (Mixed) select", `<select id="f" required><option>A</option></select>`, false, () => { window.mixed = window.kit.ui.mixedField(window.field); }, false],
        ["a (Mixed) box that no longer is", `<input id="f" required>`, true, () => { window.kit.ui.mixedField(window.field, { mixed: false }); }, true],
    ];
    for (const [what, html, before, code, after] of kinds) {
        await open(main, html);
        await expect(saveButton(main), `${what}, as it opens`).toBeEnabled({ enabled: !before });
        await change(main, code);
        // Two frames, so a wrong answer has had its chance.
        await main.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        await expect(saveButton(main), `${what}, changed`).toBeEnabled({ enabled: !after });
        await close(main);
    }
});

test("letters typed in a number box aren't nothing: they're for the app to explain", async ({ demo }) => {
    const main = await demo.mainWindow();
    await open(main, `<input id="f" type="number" required>`);
    await main.locator("#f").pressSequentially("-");
    expect(await main.evaluate(() => [window.field.value, window.field.validity.badInput])).toEqual(["", true]);
    await expect(saveButton(main)).toBeEnabled();
    await main.locator("#f").press("Backspace");
    await expect(saveButton(main)).toBeDisabled();
    await close(main);
});

test("it follows fields added, taken out, hidden, disabled and made required while it's open", async ({ demo }) => {
    const main = await demo.mainWindow();
    const save = saveButton(main);
    await open(main, `<div id="row"><input id="f" required></div>`);
    await expect(save).toBeDisabled();
    /** Each way a field stops counting, and its undoing. */
    for (const [off, on] of [
        [() => { document.getElementById("row").hidden = true; }, () => { document.getElementById("row").hidden = false; }],
        [() => { document.getElementById("row").className = "d-none"; }, () => { document.getElementById("row").className = ""; }],
        [() => { document.getElementById("row").className = "invisible"; }, () => { document.getElementById("row").className = ""; }],
        [() => { window.field.disabled = true; }, () => { window.field.disabled = false; }],
        [() => { window.field.required = false; }, () => { window.field.required = true; }],
        [() => window.field.remove(), () => document.getElementById("row").append(window.field)],
    ]) {
        await change(main, off);
        await expect(save).toBeEnabled();
        await change(main, on);
        await expect(save).toBeDisabled();
    }
    // In a disabled fieldset of the app's own.
    await change(main, () => {
        const set = document.createElement("fieldset");
        set.disabled = true;
        document.getElementById("row").append(set);
        set.append(window.field);
    });
    await expect(save).toBeEnabled();
    await close(main);

    // A second one, empty, holds the button though the first is filled in.
    await open(main, `<input id="f" value="x" required>`);
    await expect(save).toBeEnabled();
    await change(main, () => window.field.after(Object.assign(document.createElement("input"), { id: "g", required: true })));
    await expect(save).toBeDisabled();
    await change(main, () => { document.getElementById("g").value = "y"; });
    await expect(save).toBeEnabled();
    await close(main);
});

test("a required field in a closed settings card or <details> still counts", async ({ demo }) => {
    const main = await demo.mainWindow();
    await open(main, `<details><summary>More</summary><input id="f" required></details>`);
    await expect(saveButton(main)).toBeDisabled();
    await change(main, () => { window.field.value = "x"; });
    await expect(saveButton(main)).toBeEnabled();
    await close(main);

    await open(main, `<input id="f" required>`);
    await change(main, () => {
        const row = document.createElement("div");
        row.id = "row";
        window.field.replaceWith(window.kit.ui.settingsCard({ icon: "dns", title: "A Server", body: row }).element);
        row.append(window.field);
    });
    // Shut, its body is hidden by the kit's CSS.
    expect(await main.evaluate(() => getComputedStyle(window.field).visibility)).toBe("hidden");
    await expect(saveButton(main)).toBeDisabled();
    await change(main, () => { document.getElementById("row").hidden = true; });
    await expect(saveButton(main)).toBeEnabled();
    await change(main, () => { document.getElementById("row").hidden = false; });
    await expect(saveButton(main)).toBeDisabled();
    await change(main, () => { document.getElementById("row").className = "invisible"; });
    await expect(saveButton(main)).toBeEnabled();
    await close(main);
});

test("the app's own disabled holds the button too, and can't turn it on over an empty field", async ({ demo }) => {
    const main = await demo.mainWindow();
    const save = saveButton(main);
    await open(main, `<input id="f" required>`, { disabled: true });
    await expect(save).toBeDisabled();
    // Filled in, it's still the app's to turn on.
    await main.locator("#f").fill("x");
    await expect(save).toBeDisabled();
    await main.locator("#f").press("Enter");
    await change(main, () => { window.save.disabled = false; });
    await expect(save).toBeEnabled();

    await main.locator("#f").fill("");
    await expect(save).toBeDisabled();
    // However it's turned on.
    const still = await main.evaluate(() => {
        const off = [];
        window.save.disabled = false;
        off.push(window.save.matches(":disabled"));
        window.save.removeAttribute("disabled");
        off.push(window.save.matches(":disabled"));
        window.save.click();
        // Its disabled is only what the app set.
        return [...off, window.save.disabled];
    });
    expect(still).toEqual([true, true, false]);
    expect(await main.evaluate(() => window.presses)).toBe(0);
    await close(main);
});

test("kit.ui.busy() puts the button back without turning it on over an empty field, or leaving it off over a filled one", async ({ demo }) => {
    const main = await demo.mainWindow();
    const save = saveButton(main);
    await open(main, `<input id="f" value="x" required>`);
    await expect(save).toBeEnabled();
    // Emptied while it's busy.
    await change(main, () => { window.restore = window.kit.ui.busy(window.save, "Saving…"); });
    await expect(main.getByRole("button", { name: "Saving…" })).toBeDisabled();
    await change(main, () => { window.field.value = ""; });
    await change(main, () => window.restore());
    await expect(save).toBeDisabled();
    // Busy from empty, and filled in meanwhile: busy until it's put back, then on.
    await change(main, () => { window.restore = window.kit.ui.busy(window.save, "Saving…"); });
    await change(main, () => { window.field.value = "x"; });
    await main.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(main.getByRole("button", { name: "Saving…" })).toBeDisabled();
    await change(main, () => window.restore());
    await expect(save).toBeEnabled();
    await close(main);
});

test("a field emptied or filled since the last frame is looked at again on the press", async ({ demo }) => {
    const main = await demo.mainWindow();
    await open(main, `<input id="f" value="x" required>`);
    await expect(saveButton(main)).toBeEnabled();
    const counts = await main.evaluate(() => {
        const enter = () => window.field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        const counts = [];
        window.field.value = "";
        window.save.click();
        enter();
        counts.push(window.presses);
        window.field.value = "x";
        enter();
        counts.push(window.presses);
        // From action(), it can be focused and pressed at once.
        window.field.value = "";
        window.form.action(true);
        window.field.value = "x";
        window.form.action(true).focus();
        counts.push(document.activeElement === window.save);
        window.form.action(true).click();
        counts.push(window.presses);
        return counts;
    });
    expect(counts).toEqual([0, 1, true, 2]);
    await close(main);
});

test("only the primary button is held: a form with no required field, or no primary button, is as it was", async ({ demo }) => {
    const main = await demo.mainWindow();
    await open(main, `<input id="f">`);
    await expect(saveButton(main)).toBeEnabled();
    await main.locator("#f").press("Enter");
    expect(await main.evaluate(() => window.presses)).toBe(1);
    // The fieldset round it isn't drawn, or heard as a group.
    const button = await main.evaluate(() => {
        const [cancel, save] = [...document.querySelectorAll(".kit-dialog-footer .btn")].map((b) => b.getBoundingClientRect());
        return { level: cancel.top === save.top && cancel.height === save.height, gap: save.left - cancel.right };
    });
    expect(button).toEqual({ level: true, gap: 8 });
    await expect(main.getByRole("dialog").getByRole("group")).toHaveCount(0);
    await close(main);

    await open(main, `<input id="f" required>`, { actions: [{ label: "Close Form", value: false, cancel: true }, { label: "Save", value: true }] });
    await expect(saveButton(main)).toBeEnabled();
    await close(main);
});

test("it stops looking once the form has closed", async ({ demo }) => {
    const main = await demo.mainWindow();
    await open(main, `<input id="f" required>`);
    await close(main);
    const looks = await main.evaluate(async () => {
        let looks = 0;
        const body = window.form.element.querySelector(".kit-dialog-body");
        const real = body.querySelectorAll.bind(body);
        body.querySelectorAll = (selector) => {
            looks++;
            return real(selector);
        };
        await new Promise((done) => setTimeout(done, 300));
        return looks;
    });
    expect(looks).toBe(0);
});

test("the demo's Add Server: off with no address, and a wrong one is explained; a screen reader hears that it's required", async ({ demo }) => {
    const main = await demo.mainWindow();
    const openIt = () => demo.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items[0].submenu.items.find((item) => item.label === "Add Server").click());
    await openIt();
    const dialog = main.getByRole("dialog", { name: "Add Server" });
    const address = dialog.getByRole("textbox", { name: "Server address" });
    const add = dialog.getByRole("button", { name: "Add Server" });
    await expect(address).toBeFocused();
    await expect(add).toBeDisabled();
    const client = await main.context().newCDPSession(main);
    const { nodes } = await client.send("Accessibility.getFullAXTree");
    const heard = nodes.find(({ role, name }) => role?.value === "textbox" && name?.value === "Server address");
    expect(heard.properties.find(({ name }) => name === "required")?.value.value).toBe(true);

    await address.fill("drop");
    await address.press("Enter");
    await expect(dialog.getByText("Enter an address such as https://drop.example.com.")).toBeVisible();
    await expect(add).toBeEnabled();
    await address.fill("https://drop.example.com");
    await address.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(main.getByText("Server added.")).toBeVisible();
});
