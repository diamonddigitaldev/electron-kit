// Works out where each of the kit's npm tags should point, from the versions on
// npm. A tag only ever moves to a higher version, bar latest at the first finished
// release, when it leaves the pre-releases.
//
//   latest   the newest finished release, or, until there is one, the newest version
//   beta     the newest beta or finished release
//   alpha    the newest version of any kind, such as an rc
//   next     the same as alpha, and gone from the first finished release on
//
// Publishing sets one tag, and staging can't change another. The release
// workflow stages with the one stage-tag gives. The rest are moved by hand once
// the version is approved, with the commands that after or check prints.
//
//   node .github/scripts/npm-tags.mjs stage-tag <version>   the tag to stage a version with
//   node .github/scripts/npm-tags.mjs after <version>       the commands to run once it's approved
//   node .github/scripts/npm-tags.mjs check                 fails when a tag on npm is wrong
//
// check also fails when a published release isn't on npm. It only names one under
// a day old, which may still be waiting to be approved there, and one that a newer
// version there has replaced. A version on npm that isn't a published release takes no tag.
//
// It reads npm and GitHub with no credentials (GH_TOKEN only raises GitHub's rate
// limit), and changes nothing.
import fs from "node:fs";
import kitVersion from "../../main/version.js";

const { compare, isInChannel, isPrerelease, parse } = kitVersion;
const REPO = "diamonddigitaldev/electron-kit";
const DAY = 24 * 60 * 60 * 1000;
const { name: NAME } = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

// As the updater has it: a pre-release that isn't a beta is for Alpha only.
const isForBeta = (v) => isInChannel(v, "beta");
const newest = (versions) => versions.reduce((best, v) => (best === null || compare(v, best) > 0 ? v : best), null);

/**
 * Where each tag should point. null is a tag that shouldn't be there.
 * @param {string[]} versions Every version on npm
 * @returns {{ latest: string | null, beta: string | null, alpha: string | null, next: string | null }}
 */
export function npmTags(versions) {
    const all = versions.filter(parse);
    const finished = newest(all.filter((v) => !isPrerelease(v)));
    const alpha = newest(all);
    return { latest: finished ?? alpha, beta: newest(all.filter(isForBeta)), alpha, next: finished ? null : alpha };
}

/** The tag for a version's own kind. */
const kindOf = (version) => (!isPrerelease(version) ? "latest" : isForBeta(version) ? "beta" : "alpha");

/**
 * The one tag to stage a version with: its own kind's.
 * @param {string} version
 * @param {string[]} published Every version on npm
 */
export function stageTag(version, published) {
    if (!parse(version)) throw new Error(`"${version}" isn't a version.`);
    const tag = kindOf(version);
    const target = npmTags([...published, version])[tag];
    if (target !== version) throw new Error(`${version} can't be staged: npm needs a tag for it, and ${tag} belongs to ${target}, which is newer.`);
    return tag;
}

/**
 * What's wrong with the tags on npm, each with the command that puts it right.
 * @param {Record<string, string>} tags The tags on npm
 * @param {string[]} versions Every version on npm
 * @returns {{ problem: string, command: string }[]}
 */
export function wrongTags(tags, versions) {
    const targets = npmTags(versions);
    // A tag that's on npm and isn't one of these shouldn't be there.
    const all = [...new Set([...Object.keys(targets), ...Object.keys(tags)])].map((tag) => [tag, targets[tag] ?? null]);
    return all.filter(([tag, want]) => (tags[tag] ?? null) !== want).map(([tag, want]) => ({
        problem: `${tag} is ${tags[tag] ?? "missing"}, and should be ${want ?? "gone"}.`,
        command: want === null ? `npm dist-tag rm ${NAME} ${tag}` : `npm dist-tag add ${NAME}@${want} ${tag}`,
    }));
}

/** The versions that are published releases. */
export const onlyReleased = (versions, releases) => versions.filter((v) => releases.some((r) => r.version === v));

/**
 * The published releases that aren't on npm. One under a day old may still be
 * waiting to be approved there. One that's older than its own kind's tag was
 * replaced: it can't be staged again, and approving it would move the tag back.
 * Each list is oldest first, the order to approve them in.
 * @param {{ version: string, at: number }[]} releases Each release, and when it was published
 * @param {string[]} versions Every version on npm
 * @param {number} now
 * @returns {{ missing: string[], waiting: string[], replaced: string[] }}
 */
export function notOnNpm(releases, versions, now) {
    const found = { missing: [], waiting: [], replaced: [] };
    for (const { version, at } of releases.toSorted((a, b) => compare(a.version, b.version))) {
        if (versions.includes(version)) continue;
        const tag = kindOf(version);
        const kind = npmTags([...versions, version])[tag] !== version ? "replaced" : now - at < DAY ? "waiting" : "missing";
        found[kind].push(version);
    }
    return found;
}

/** The commands that are left once a version has been staged, approved and published with its own tag. */
export function commandsAfter(version, tags, published) {
    const versions = [...new Set([...published, version])];
    // Only the kit's own tags: check names any other, and a release never removes one.
    const own = Object.fromEntries(Object.entries(tags).filter(([tag]) => tag in npmTags([])));
    return wrongTags({ ...own, [stageTag(version, published)]: version }, versions).map(({ command }) => command);
}

async function readNpm() {
    // npm serves this for up to 5 minutes from a cache that ignores no-cache. A
    // query of its own misses it.
    const response = await fetch(`https://registry.npmjs.org/${NAME.replace("/", "%2f")}?t=${Date.now()}`);
    if (!response.ok) throw new Error(`npm answered ${response.status} for ${NAME}.`);
    const { versions, "dist-tags": tags } = await response.json();
    return { versions: Object.keys(versions), tags };
}

async function readReleases() {
    const token = process.env.GH_TOKEN;
    const releases = [];
    for (let page = 1; ; page++) {
        const response = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100&page=${page}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
        if (!response.ok) {
            const hint = !token && [403, 429].includes(response.status) ? " If that's its hourly limit, set GH_TOKEN." : "";
            throw new Error(`GitHub answered ${response.status} for ${REPO}'s releases.${hint}`);
        }
        const some = await response.json();
        releases.push(...some);
        if (some.length < 100) break;
    }
    const found = releases.filter((r) => !r.draft && /^\d/.test(r.tag_name) && parse(r.tag_name)).map((r) => ({ version: r.tag_name, at: Date.parse(r.published_at) }));
    // There are always some, so none is a failed read. The release workflow
    // refuses a tag such as v1.0.0, so that counts for nothing.
    if (found.length === 0) throw new Error(`GitHub gave no releases for ${REPO}.`);
    return found;
}

/**
 * Compares npm with the published releases, and prints what it finds.
 * @returns {Promise<boolean>} Whether everything is right
 */
export async function check() {
    const [{ versions, tags }, releases] = await Promise.all([readNpm(), readReleases()]);
    const published = onlyReleased(versions, releases);
    const wrong = wrongTags(tags, published);
    const { missing, waiting, replaced } = notOnNpm(releases, published, Date.now());
    for (const version of missing) console.log(`${version} is released, but isn't on npm. If it's staged, approve it on npmjs.com, before any newer one.`);
    for (const { problem, command } of wrong) console.log(`${problem}\n    ${command}`);
    for (const version of waiting) console.log(`${version} was released under a day ago, and isn't on npm yet.`);
    for (const version of replaced) console.log(`${version} never reached npm, and a newer version has. If it's still staged, reject it.`);
    if (wrong.length === 0) console.log(`Every tag is right: ${Object.entries(tags).map(([tag, v]) => `${tag} ${v}`).join(", ")}.`);
    return wrong.length === 0 && missing.length === 0;
}

// Older versions of Node would skip what's below, and look like a pass.
if (import.meta.main === undefined) throw new Error("npm-tags.mjs needs Node.js 24.2 or later.");

if (import.meta.main) {
    const [command, wanted] = process.argv.slice(2);
    if (command === "stage-tag") {
        const [{ versions }, releases] = await Promise.all([readNpm(), readReleases()]);
        console.log(stageTag(wanted, onlyReleased(versions, releases)));
    } else if (command === "after") {
        const [{ versions, tags }, releases] = await Promise.all([readNpm(), readReleases()]);
        console.log(commandsAfter(wanted, tags, onlyReleased(versions, releases)).join("\n"));
    } else if (command === "check") {
        process.exitCode = (await check()) ? 0 : 1;
    } else {
        console.error("Give stage-tag <version>, after <version> or check.");
        process.exitCode = 1;
    }
}
