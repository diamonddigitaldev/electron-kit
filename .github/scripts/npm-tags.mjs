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
// It reads npm with no credentials, and changes nothing.
import fs from "node:fs";
import kitVersion from "../../main/version.js";

const { compare, isInChannel, isPrerelease, parse } = kitVersion;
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

/**
 * The one tag to stage a version with: its own kind's.
 * @param {string} version
 * @param {string[]} published Every version on npm
 */
export function stageTag(version, published) {
    if (!parse(version)) throw new Error(`"${version}" isn't a version.`);
    const tag = !isPrerelease(version) ? "latest" : isForBeta(version) ? "beta" : "alpha";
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
    return Object.entries(npmTags(versions)).filter(([tag, want]) => (tags[tag] ?? null) !== want).map(([tag, want]) => ({
        problem: `${tag} is ${tags[tag] ?? "missing"}, and should be ${want ?? "gone"}.`,
        command: want === null ? `npm dist-tag rm ${NAME} ${tag}` : `npm dist-tag add ${NAME}@${want} ${tag}`,
    }));
}

/** The commands that are left once a version has been staged, approved and published with its own tag. */
export function commandsAfter(version, tags, published) {
    const versions = [...new Set([...published, version])];
    return wrongTags({ ...tags, [stageTag(version, published)]: version }, versions).map(({ command }) => command);
}

async function readNpm() {
    // npm serves this for up to 5 minutes from a cache that ignores no-cache. A
    // query of its own misses it.
    const response = await fetch(`https://registry.npmjs.org/${NAME.replace("/", "%2f")}?t=${Date.now()}`);
    if (!response.ok) throw new Error(`npm answered ${response.status} for ${NAME}.`);
    const { versions, "dist-tags": tags } = await response.json();
    return { versions: Object.keys(versions), tags };
}

if (import.meta.main) {
    const [command, wanted] = process.argv.slice(2);
    const { versions, tags } = await readNpm();
    if (command === "stage-tag") {
        console.log(stageTag(wanted, versions));
    } else if (command === "after") {
        console.log(commandsAfter(wanted, tags, versions).join("\n"));
    } else if (command === "check") {
        const wrong = wrongTags(tags, versions);
        for (const { problem, command: fix } of wrong) console.log(`${problem}\n    ${fix}`);
        if (wrong.length === 0) console.log(`Every tag is right: ${Object.entries(tags).map(([tag, v]) => `${tag} ${v}`).join(", ")}.`);
        process.exitCode = wrong.length === 0 ? 0 : 1;
    } else {
        console.error("Give stage-tag <version>, after <version> or check.");
        process.exitCode = 1;
    }
}
