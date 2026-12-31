"use strict";

// Where something is actually drawn: an element's screenshot, read back pixel
// by pixel, and the box around every pixel that differs from its background
// (the top-left corner's colour). So a check can see where a glyph's ink is,
// not where its box is: an icon font's glyph can sit off-centre in a
// perfectly centred box.

/**
 * The box around an element's ink, and the element's own size, in CSS pixels.
 * @param {import("@playwright/test").Page} page
 * @param {import("@playwright/test").Locator} locator
 * @param {{ threshold?: number }} [options] - How far a channel may be from the background's and still count as background.
 * @returns {Promise<{ width: number, height: number, ink: { left: number, top: number, right: number, bottom: number } | null }>}
 */
async function inkBox(page, locator, { threshold = 48 } = {}) {
    const png = (await locator.screenshot({ animations: "disabled", caret: "hide" })).toString("base64");
    const box = await locator.boundingBox();
    return page.evaluate(async ({ png, box, threshold }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        // The background: a pixel just inside the corner, clear of a rounded border.
        const at = (x, y) => (y * canvas.width + x) * 4;
        const corner = at(Math.round(canvas.width / 2), 3);
        const bg = [data[corner], data[corner + 1], data[corner + 2]];
        // Only the middle, clear of the element's own border.
        const margin = Math.round(4 * (canvas.width / box.width));
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        for (let y = margin; y < canvas.height - margin; y++) {
            for (let x = margin; x < canvas.width - margin; x++) {
                const i = at(x, y);
                if (Math.max(Math.abs(data[i] - bg[0]), Math.abs(data[i + 1] - bg[1]), Math.abs(data[i + 2] - bg[2])) > threshold) {
                    left = Math.min(left, x);
                    top = Math.min(top, y);
                    right = Math.max(right, x + 1);
                    bottom = Math.max(bottom, y + 1);
                }
            }
        }
        const scale = canvas.width / box.width;
        return {
            width: box.width,
            height: box.height,
            ink: left === Infinity ? null : { left: left / scale, top: top / scale, right: right / scale, bottom: bottom / scale },
        };
    }, { png, box, threshold });
}

/** How far the ink's centre is from the element's, across and down, in CSS pixels. */
function offCentre({ width, height, ink }) {
    return { x: (ink.left + ink.right) / 2 - width / 2, y: (ink.top + ink.bottom) / 2 - height / 2 };
}

/**
 * The rows an element draws in: those that change when it's hidden, for a part
 * with others round it. A row counts from `edge` of the biggest change.
 * @param {import("@playwright/test").Page} page
 * @param {import("@playwright/test").Locator} locator
 * @param {number} [edge]
 * @returns {Promise<{ count: number, middle: number, exact: number }>} How many of the screen's own pixels tall, the middle in
 *   CSS pixels from the window's top, and the same with a faint first or last row counted for as much of it as is drawn.
 */
async function drawnRows(page, locator, edge = 0.1) {
    const box = await locator.boundingBox();
    // The space round it is kept inside the window: a screenshot leaves out what isn't. The element has to be in it already.
    const [right, bottom] = await page.evaluate(() => [innerWidth, innerHeight]);
    if (box.x < 0 || box.y < 0 || box.x + box.width > right || box.y + box.height > bottom) throw new Error("It isn't all inside the window.");
    const clip = { x: Math.max(0, Math.floor(box.x) - 4), y: Math.max(0, Math.floor(box.y) - 6) };
    clip.width = Math.min(right, Math.ceil(box.x + box.width) + 4) - clip.x;
    clip.height = Math.min(bottom, Math.ceil(box.y + box.height) + 6) - clip.y;
    const shot = async () => (await page.screenshot({ clip, animations: "disabled", caret: "hide" })).toString("base64");
    const shown = await shot();
    await locator.evaluate((element) => element.style.setProperty("visibility", "hidden", "important"));
    const hidden = await shot();
    await locator.evaluate((element) => element.style.removeProperty("visibility"));
    const rows = await page.evaluate(async ({ shots, edge }) => {
        const [a, b] = await Promise.all(shots.map(async (png) => {
            const image = new Image();
            image.src = `data:image/png;base64,${png}`;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
            const context = canvas.getContext("2d");
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, canvas.width, canvas.height);
        }));
        // Each row's biggest change.
        const change = Array.from({ length: a.height }, (_, y) => {
            let most = 0;
            for (let i = y * a.width * 4; i < (y + 1) * a.width * 4; i++) most = Math.max(most, Math.abs(a.data[i] - b.data[i]));
            return most;
        });
        const least = Math.max(...change) * edge;
        if (least === 0) return null;
        const top = change.findIndex((c) => c > least);
        const last = change.findLastIndex((c) => c > least);
        const drawn = (row) => change[row] / Math.max(...change);
        return { top, bottom: last + 1, exact: (top + 1 - drawn(top) + last + drawn(last)) / 2, height: a.height };
    }, { shots: [shown, hidden], edge });
    if (!rows) throw new Error("Nothing was drawn there.");
    const at = (row) => clip.y + row * (clip.height / rows.height);
    return { count: rows.bottom - rows.top, middle: at((rows.top + rows.bottom) / 2), exact: at(rows.exact) };
}

/** The middle of what an element draws, in CSS pixels from the window's top. An edge counts from half its biggest change. */
async function drawnMiddle(page, locator) {
    return (await drawnRows(page, locator, 0.5)).middle;
}

module.exports = { inkBox, offCentre, drawnRows, drawnMiddle };
