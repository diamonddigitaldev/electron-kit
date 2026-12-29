// The last job of app-release.yml: both platforms' files, in the order a
// release attaches them.
//
//   node attach.mjs list <folder>     lists them, from what each build gave
//   node attach.mjs check <folder>    and checks the files handed on against it
//   node attach.mjs attach <folder>   and attaches them to the release
//
// The folder holds app-release-windows/ and app-release-linux/. WINDOWS_FILES
// and LINUX_FILES are each build's list of names, sizes and SHA-256s.
//
// The files go up in steps, each checked on GitHub before the next: the
// installers and packages, the blockmap, latest.yml, then latest-linux.yml. A
// file the release already has is never replaced. The same file is kept, so a
// run that failed part way can be run again, and a different one stops it
// before anything goes up.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, PLATFORMS, SAFE_NAME } from "./files.mjs";

/**
 * Both builds' files in the order they're attached, in steps.
 * @param {{ windows: string, linux: string }} lists Each build's list, as JSON.
 * @returns {{ platform: string, name: string, size: number, sha256: string }[][]}
 */
export function plan(lists) {
    const all = Object.keys(PLATFORMS).flatMap((platform) => {
        if (!lists[platform]) throw new Error(`The ${platform} build gave no files.`);
        const files = JSON.parse(lists[platform]).map(({ name, size, sha256 }) => ({ platform, name, size, sha256 }));
        const { packages, blockmaps, update } = PLATFORMS[platform];
        const wanted = [...packages, ...blockmaps, update];
        for (const file of files) {
            if (!SAFE_NAME.test(file.name) || !Number.isSafeInteger(file.size) || !/^[0-9a-f]{64}$/.test(file.sha256)) {
                throw new Error(`The ${platform} build gave a file that can't be attached: ${JSON.stringify(file)}`);
            }
        }
        const matches = (end) => files.filter(({ name }) => (end === update ? name === end : name.endsWith(end)));
        if (files.length !== wanted.length || wanted.some((end) => matches(end).length !== 1)) {
            throw new Error(`The ${platform} build must give one each of ${wanted.join(", ")}, but gave ${files.map(({ name }) => name).join(", ") || "nothing"}.`);
        }
        return files;
    });
    const updates = Object.values(PLATFORMS).map(({ update }) => update);
    const blockmap = ({ name }) => name.endsWith(".blockmap");
    return [
        all.filter((file) => !blockmap(file) && !updates.includes(file.name)),
        all.filter(blockmap),
        ...updates.map((update) => all.filter(({ name }) => name === update)),
    ];
}

/** Where a build's file was handed on to. */
const fileIn = (folder, { platform, name }) => path.join(folder, `app-release-${platform}`, name);

/**
 * Throws unless the folder holds exactly the files the builds gave.
 * @param {string} folder
 * @param {ReturnType<typeof plan>} steps
 */
export function checkFolder(folder, steps) {
    const files = steps.flat();
    for (const platform of Object.keys(PLATFORMS)) {
        const expected = files.filter((file) => file.platform === platform).map(({ name }) => name).sort();
        const there = fs.readdirSync(path.join(folder, `app-release-${platform}`)).sort();
        if (there.join("\n") !== expected.join("\n")) {
            throw new Error(`The ${platform} build gave ${expected.join(", ")}, but handed on ${there.join(", ") || "nothing"}.`);
        }
    }
    for (const file of files) {
        const { size, sha256 } = describe(fileIn(folder, file));
        if (size !== file.size || sha256 !== file.sha256) throw new Error(`${file.name} isn't the file its build gave.`);
    }
}

/**
 * Attaches the files to the release.
 * @param {{
 *     folder: string,
 *     steps: ReturnType<typeof plan>,
 *     release: { id: string, tag: string, prerelease: boolean, commit: string },
 *     repository: string,
 *     gh: (args: string[]) => string,
 *     wait?: () => Promise<void>,
 *     log?: (line: string) => void,
 * }} options gh runs GitHub's command line and gives what it printed.
 */
export async function attach({ folder, steps, release, repository, gh, wait = () => new Promise((resolve) => setTimeout(resolve, 3000)), log = console.log }) {
    checkFolder(folder, steps);

    // Building takes minutes, so the release must still be the one it was for.
    const now = JSON.parse(gh(["api", `repos/${repository}/releases/tags/${release.tag}`]));
    if (String(now.id) !== release.id || now.draft || now.prerelease !== release.prerelease) {
        throw new Error(`The release ${release.tag} has changed since this run started. Nothing was attached.`);
    }
    // tags/: a branch can have the same name.
    const { sha } = JSON.parse(gh(["api", `repos/${repository}/commits/tags/${release.tag}`]));
    if (sha !== release.commit) throw new Error(`The tag ${release.tag} is now at ${sha}, but this run built ${release.commit}. Nothing was attached.`);

    const assets = () => new Map(JSON.parse(gh(["api", "--paginate", "--slurp", `repos/${repository}/releases/${release.id}/assets?per_page=100`])).flat().map((asset) => [asset.name, asset]));
    const same = (asset, file) => asset?.state === "uploaded" && asset.size === file.size && asset.digest === `sha256:${file.sha256}`;

    const before = assets();
    const different = steps.flat().filter((file) => before.has(file.name) && !same(before.get(file.name), file));
    if (different.length > 0) {
        throw new Error(`The release already has different files named ${different.map(({ name }) => name).join(", ")}. Nothing was attached. Delete every file this workflow attached from the release, then run it again.`);
    }

    for (const step of steps) {
        const missing = step.filter((file) => !before.has(file.name));
        for (const { name } of step.filter((file) => before.has(file.name))) log(`Already attached: ${name}`);
        if (missing.length > 0) gh(["release", "upload", release.tag, ...missing.map((file) => fileIn(folder, file)), "--repo", repository]);

        // GitHub works out each SHA-256 as it takes the file, which can take a few seconds.
        let wrong = step;
        for (let attempt = 0; attempt < 10 && wrong.length > 0; attempt++) {
            if (attempt > 0) await wait();
            const there = assets();
            wrong = step.filter((file) => !same(there.get(file.name), file));
        }
        if (wrong.length > 0) throw new Error(`GitHub doesn't have ${wrong.map(({ name }) => name).join(", ")} as built, so nothing after it was attached.`);
        for (const { name, size, sha256 } of missing) log(`Attached: ${name}  ${size} bytes  sha256 ${sha256}`);
    }
}

async function main([mode, folder], env) {
    if (!["list", "check", "attach"].includes(mode) || !folder) {
        console.error("Usage: node attach.mjs <list|check|attach> <folder>");
        process.exit(2);
    }
    const steps = plan({ windows: env.WINDOWS_FILES, linux: env.LINUX_FILES });
    if (mode === "attach") {
        await attach({
            folder,
            steps,
            release: { id: env.RELEASE_ID, tag: env.RELEASE_TAG, prerelease: env.PRERELEASE === "true", commit: env.GITHUB_SHA },
            repository: env.GITHUB_REPOSITORY,
            gh: (args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "inherit"] }),
        });
    } else if (mode === "check") {
        checkFolder(folder, steps);
        console.log("The files handed on are the ones each build gave.");
    }
    const summary = [
        mode === "attach" ? "Attached, in this order:" : "A release would attach these, in this order. Nothing was attached.",
        "",
        "| | File | Bytes | SHA-256 |",
        "|---|---|---|---|",
        ...steps.flat().map(({ name, size, sha256 }, index) => `| ${index + 1} | ${name} | ${size} | \`${sha256}\` |`),
        "",
    ].join("\n");
    console.log(summary);
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY, summary);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
    main(process.argv.slice(2), process.env).catch((error) => {
        console.log(`::error title=Release files::${error.message}`);
        process.exit(1);
    });
}
