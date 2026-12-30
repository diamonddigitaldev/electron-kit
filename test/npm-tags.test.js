"use strict";

// Where the kit's npm tags should point (.github/scripts/npm-tags.mjs), and
// which one the release workflow stages a version with.

const test = require("node:test");
const assert = require("node:assert/strict");

const script = () => import("../.github/scripts/npm-tags.mjs");
const KIT = "@diamonddigitaldev/electron-kit";

test("until there's a finished release, every tag follows the newest version it takes", async () => {
    const { npmTags } = await script();
    // beta.9 and beta.10: numbers, not text.
    assert.deepEqual(npmTags(["0.1.0-beta.9", "0.1.0-beta.10", "0.1.0-beta.1"]), { latest: "0.1.0-beta.10", beta: "0.1.0-beta.10", alpha: "0.1.0-beta.10", next: "0.1.0-beta.10" });
    assert.deepEqual(npmTags(["0.1.0-beta.17", "0.2.0-alpha.1"]), { latest: "0.2.0-alpha.1", beta: "0.1.0-beta.17", alpha: "0.2.0-alpha.1", next: "0.2.0-alpha.1" });
    assert.deepEqual(npmTags(["0.2.0-alpha.1"]), { latest: "0.2.0-alpha.1", beta: null, alpha: "0.2.0-alpha.1", next: "0.2.0-alpha.1" });
});

test("a finished release takes latest, beta and alpha, and next goes; a newer pre-release leaves latest", async () => {
    const { npmTags } = await script();
    assert.deepEqual(npmTags(["1.0.0-beta.2", "1.0.0"]), { latest: "1.0.0", beta: "1.0.0", alpha: "1.0.0", next: null });
    assert.deepEqual(npmTags(["1.0.0", "1.1.0-beta.1"]), { latest: "1.0.0", beta: "1.1.0-beta.1", alpha: "1.1.0-beta.1", next: null });
    assert.deepEqual(npmTags(["1.0.0", "1.1.0-beta.1", "1.1.0-alpha.4"]), { latest: "1.0.0", beta: "1.1.0-beta.1", alpha: "1.1.0-beta.1", next: null });
    // A fix to an old line moves nothing back.
    assert.deepEqual(npmTags(["1.0.0", "2.0.0", "1.0.1"]), { latest: "2.0.0", beta: "2.0.0", alpha: "2.0.0", next: null });
});

test("a pre-release that isn't a beta, such as an rc, is for alpha, as in the updater's channels", async () => {
    const { npmTags, stageTag } = await script();
    for (const version of ["0.2.0-rc.1", "0.2.0-dev.1"]) {
        assert.equal(stageTag(version, ["0.1.0-beta.17"]), "alpha");
        assert.deepEqual(npmTags(["0.1.0-beta.17", version]), { latest: version, beta: "0.1.0-beta.17", alpha: version, next: version });
    }
});

test("a version is staged with its own kind's tag, and refused when that tag belongs to a newer one", async () => {
    const { stageTag } = await script();
    assert.equal(stageTag("0.1.0-beta.17", ["0.1.0-beta.16"]), "beta");
    assert.equal(stageTag("0.2.0-alpha.1", ["0.1.0-beta.16"]), "alpha");
    assert.equal(stageTag("1.0.0", ["1.0.0-beta.1"]), "latest");
    // A dry run of a version npm already has.
    assert.equal(stageTag("0.1.0-beta.16", ["0.1.0-beta.16"]), "beta");
    assert.throws(() => stageTag("1.0.1", ["1.0.0", "2.0.0"]), /latest belongs to 2\.0\.0/);
    assert.throws(() => stageTag("0.1.0-beta.17", ["1.0.0"]), /beta belongs to 1\.0\.0/);
    assert.throws(() => stageTag("next", []), /isn't a version/);
});

test("once it's published, the commands move every other tag that's behind, and only those", async () => {
    const { commandsAfter } = await script();
    const tags = { latest: "0.1.0-beta.1", next: "0.1.0-beta.16" };
    assert.deepEqual(commandsAfter("0.1.0-beta.17", tags, ["0.1.0-beta.1", "0.1.0-beta.16"]), [
        `npm dist-tag add ${KIT}@0.1.0-beta.17 latest`,
        `npm dist-tag add ${KIT}@0.1.0-beta.17 alpha`,
        `npm dist-tag add ${KIT}@0.1.0-beta.17 next`,
    ]);
    const all = { latest: "0.1.0-beta.17", beta: "0.1.0-beta.17", alpha: "0.1.0-beta.17", next: "0.1.0-beta.17" };
    assert.deepEqual(commandsAfter("1.0.0", all, ["0.1.0-beta.17"]), [
        `npm dist-tag add ${KIT}@1.0.0 beta`,
        `npm dist-tag add ${KIT}@1.0.0 alpha`,
        `npm dist-tag rm ${KIT} next`,
    ]);
});

test("the check names each wrong tag, what it points to and what it should", async () => {
    const { wrongTags } = await script();
    const right = { latest: "1.0.0", beta: "1.1.0-beta.1", alpha: "1.1.0-beta.1" };
    const versions = ["1.0.0", "1.1.0-beta.1"];
    assert.deepEqual(wrongTags(right, versions), []);
    assert.deepEqual(wrongTags({ ...right, beta: "1.0.0", next: "1.0.0" }, versions).map(({ problem }) => problem), [
        "beta is 1.0.0, and should be 1.1.0-beta.1.",
        "next is 1.0.0, and should be gone.",
    ]);
    assert.deepEqual(wrongTags({ latest: "1.0.0", beta: "1.1.0-beta.1" }, versions).map(({ problem }) => problem), ["alpha is missing, and should be 1.1.0-beta.1."]);
});

test("a release from an old line leaves latest, beta and alpha where they are", async () => {
    const { commandsAfter, npmTags, wrongTags } = await script();
    // 3.0.14 was the newest, and a fix to version 2 came out after it.
    const versions = ["2.2.1", "3.0.13", "3.0.14", "2.2.2"];
    assert.deepEqual(npmTags(versions), { latest: "3.0.14", beta: "3.0.14", alpha: "3.0.14", next: null });
    // And once 3.0.14 has moved latest, the tags it left behind are wrong.
    const behind = { latest: "3.0.14", beta: "3.0.13", alpha: "3.0.13" };
    assert.deepEqual(wrongTags(behind, versions).map(({ problem }) => problem), ["beta is 3.0.13, and should be 3.0.14.", "alpha is 3.0.13, and should be 3.0.14."]);
    assert.deepEqual(commandsAfter("3.0.14", { latest: "3.0.13", beta: "3.0.13", alpha: "3.0.13" }, ["3.0.13"]), [
        `npm dist-tag add ${KIT}@3.0.14 beta`,
        `npm dist-tag add ${KIT}@3.0.14 alpha`,
    ]);
});

test("a tag that no release gives is wrong", async () => {
    const { wrongTags } = await script();
    assert.deepEqual(wrongTags({ latest: "1.0.0", beta: "1.0.0", alpha: "1.0.0", stable: "1.0.0" }, ["1.0.0"]), [
        { problem: "stable is 1.0.0, and should be gone.", command: `npm dist-tag rm ${KIT} stable` },
    ]);
    // A release's own commands leave it alone.
    const { commandsAfter } = await script();
    assert.deepEqual(commandsAfter("1.0.1", { latest: "1.0.0", beta: "1.0.1", alpha: "1.0.1", v0: "0.9.0" }, ["0.9.0", "1.0.0"]), []);
});

test("a release must be on npm, a day after it's published at the latest", async () => {
    const { notOnNpm } = await script();
    const now = Date.parse("2026-12-30T12:00:00Z");
    const hours = (n) => now - n * 60 * 60 * 1000;
    const DAY = 24 * 60 * 60 * 1000;
    const releases = [{ version: "1.0.0", at: hours(900) }, { version: "1.0.1", at: hours(25) }, { version: "1.0.2", at: hours(23) }];
    assert.deepEqual(notOnNpm(releases.slice(0, 2), ["1.0.0"], now), { missing: ["1.0.1"], waiting: [], replaced: [] });
    // Both staged, and neither approved: only the newer one should be.
    assert.deepEqual(notOnNpm(releases, ["1.0.0"], now), { missing: [], waiting: ["1.0.2"], replaced: ["1.0.1"] });
    assert.deepEqual(notOnNpm(releases, ["1.0.0"], now + DAY), { missing: ["1.0.2"], waiting: [], replaced: ["1.0.1"] });
    assert.deepEqual(notOnNpm(releases, ["1.0.0", "1.0.1", "1.0.2"], now), { missing: [], waiting: [], replaced: [] });
    // Rejected, as a newer one was approved in its place.
    assert.deepEqual(notOnNpm(releases, ["1.0.0", "1.0.2"], now), { missing: [], waiting: [], replaced: ["1.0.1"] });
    // A newer alpha doesn't replace a beta.
    const beta = [{ version: "1.1.0-beta.1", at: hours(48) }];
    assert.deepEqual(notOnNpm(beta, ["1.0.0", "1.2.0-alpha.1"], now).missing, ["1.1.0-beta.1"]);
    assert.deepEqual(notOnNpm([...beta, { version: "1.2.0-alpha.1", at: hours(48) }], ["1.0.0"], now).missing, ["1.1.0-beta.1", "1.2.0-alpha.1"]);
});

test("the whole check reads npm and GitHub, and stops when it can't", async (t) => {
    const { check } = await script();
    const lines = [];
    t.mock.method(console, "log", (line) => lines.push(line));
    const right = { latest: "1.0.0", beta: "1.0.0", alpha: "1.0.0" };
    const run = ({ tags = right, released = ["1.0.0"], github, npm } = {}) => {
        t.mock.method(globalThis, "fetch", async (address) => {
            const { status = 200, body } = new URL(address).host === "api.github.com"
                ? github ?? { body: [...released.map((v) => ({ tag_name: v, draft: false, published_at: "2026-01-01T00:00:00Z" })), { tag_name: "2.0.0", draft: true, published_at: null }] }
                : npm ?? { body: { versions: { "1.0.0": {} }, "dist-tags": tags } };
            return new Response(JSON.stringify(body), { status });
        });
        return check();
    };
    assert.equal(await run(), true);
    assert.deepEqual(lines, ["Every tag is right: latest 1.0.0, beta 1.0.0, alpha 1.0.0."]);
    assert.equal(await run({ tags: { ...right, next: "1.0.0" } }), false);
    // A version put on npm by mistake takes no tag, though npm publish gives it latest.
    assert.equal(await run({ npm: { body: { versions: { "1.0.0": {}, "9.0.0": {} }, "dist-tags": { ...right, latest: "9.0.0" } } } }), false);
    assert.match(lines.at(-1), /^latest is 9\.0\.0, and should be 1\.0\.0\./);
    assert.equal(await run({ released: ["1.0.0", "1.0.1"] }), false);
    assert.match(lines.at(-2), /^1\.0\.1 is released, but isn't on npm\./);
    await assert.rejects(run({ github: { status: 403, body: {} } }), /GitHub answered 403/);
    await assert.rejects(run({ github: { body: [] } }), /no releases/);
    await assert.rejects(run({ npm: { status: 500, body: {} } }), /npm answered 500/);
});
