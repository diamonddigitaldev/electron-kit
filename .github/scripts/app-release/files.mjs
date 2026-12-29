// Checks one platform's build in app-release.yml, and lists the files a release
// attaches from it. Run in the app's folder, after electron-builder:
//
//   node files.mjs <windows|linux> <folder to copy the files to>
//
// - Every file in dist/ is either attached or known not to be. Anything else
//   fails, so nothing new is attached, or left out, unnoticed.
// - The update file must name every package here, and nothing else, with its
//   size and SHA-512. A package it leaves out would never update.
// - The packaged app must look for updates in this repository's releases.
//
// It copies the files to the folder, and writes their names, sizes and SHA-256s
// to GITHUB_OUTPUT as JSON, in an output named for the platform.
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const PLATFORMS = {
    windows: { packages: [".exe"], blockmaps: [".exe.blockmap"], update: "latest.yml" },
    linux: { packages: [".AppImage", ".deb", ".rpm"], blockmaps: [], update: "latest-linux.yml" },
};

// electron-builder's own records of the build, never attached.
const RECORDS = new Set(["builder-debug.yml", "builder-effective-config.yaml"]);

// GitHub renames a file whose name has anything else in it, and then the update
// file wouldn't name it. It also keeps a name from being a path or an option.
export const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** js-yaml as the app's electron-updater loads it, so an update file reads here as it does in the app. */
export function loadYaml(appDirectory) {
    const updater = createRequire(path.resolve(appDirectory, "package.json")).resolve("electron-updater/package.json");
    return createRequire(updater)("js-yaml");
}

/**
 * A file's size and hashes.
 * @param {string} file
 */
export function describe(file) {
    const data = fs.readFileSync(file);
    return {
        name: path.basename(file),
        size: data.length,
        sha256: crypto.createHash("sha256").update(data).digest("hex"),
        sha512: crypto.createHash("sha512").update(data).digest("base64"),
    };
}

/**
 * The files a release attaches from a build, the update file last, and what's
 * wrong with them.
 * @param {{ dist: string, platform: "windows" | "linux", version: string, repository: string, yaml: { load(text: string): any } }} build
 */
export function checkBuild({ dist, platform, version, repository, yaml }) {
    const { packages, blockmaps, update } = PLATFORMS[platform];
    const problems = [];
    const names = [];
    const left = [];
    const unpacked = [];

    for (const entry of fs.readdirSync(dist, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const { name } = entry;
        if (entry.isDirectory()) {
            left.push(`${name}/`);
            if (name.endsWith("-unpacked")) unpacked.push(name);
        } else if (RECORDS.has(name)) {
            left.push(name);
        } else if (entry.isFile() && (name === update || [...packages, ...blockmaps].some((ext) => name.endsWith(ext)))) {
            names.push(name);
        } else {
            problems.push(`${name} isn't a file a release attaches, or one it's known to leave out.`);
        }
    }

    const found = [];
    for (const ext of [...packages, ...blockmaps]) {
        const matches = names.filter((name) => name.endsWith(ext));
        if (matches.length !== 1) problems.push(`Expected one ${ext} file, but there are ${matches.length}.`);
        found.push(...matches);
    }
    for (const name of found) {
        if (!SAFE_NAME.test(name)) problems.push(`GitHub would rename ${name}. Give it an artifactName of letters, digits, hyphens, dots and underscores.`);
        if (!name.includes(version)) problems.push(`${name} doesn't have the version, ${version}, in its name.`);
    }
    for (const ext of blockmaps) {
        const name = found.find((file) => file.endsWith(ext));
        if (name && !found.includes(name.slice(0, -".blockmap".length))) problems.push(`${name} has no installer beside it.`);
    }

    const files = found.map((name) => describe(path.join(dist, name)));
    if (names.includes(update)) {
        problems.push(...checkUpdateFile({ text: fs.readFileSync(path.join(dist, update), "utf8"), update, version, yaml, files: files.filter(({ name }) => packages.some((ext) => name.endsWith(ext))) }));
        files.push(describe(path.join(dist, update)));
    } else {
        problems.push(`The build has no ${update}.`);
    }

    const config = unpacked.length === 1 ? path.join(dist, unpacked[0], "resources", "app-update.yml") : undefined;
    if (!config || !fs.existsSync(config)) {
        problems.push("The packaged app has no app-update.yml, so it can't look for updates.");
    } else {
        const { provider, owner, repo, host } = yaml.load(fs.readFileSync(config, "utf8")) ?? {};
        const address = `${owner}/${repo}`;
        if (provider !== "github" || (host && host !== "github.com") || address.toLowerCase() !== repository.toLowerCase()) {
            problems.push(`The packaged app looks for updates at ${provider} ${address}, not in ${repository}'s releases on GitHub.`);
        }
    }
    return { files, left, problems };
}

/** What's wrong with an update file, given the packages it must name. */
function checkUpdateFile({ text, update, version, yaml, files }) {
    const problems = [];
    const info = yaml.load(text) ?? {};
    if (info.version !== version) problems.push(`${update} gives the version as ${info.version}, not ${version}.`);
    const listed = Array.isArray(info.files) ? info.files : [];
    for (const { name } of files) {
        if (!listed.some(({ url }) => url === name)) problems.push(`${update} doesn't name ${name}.`);
    }
    for (const { url, size, sha512 } of listed) {
        const file = files.find(({ name }) => name === url);
        if (!file) problems.push(`${update} names ${url}, which isn't a package in this build.`);
        else if (file.size !== size || file.sha512 !== sha512) problems.push(`${update} gives ${url} another size or SHA-512.`);
    }
    // The older form of the same, which names one package.
    const main = files.find(({ name }) => name === info.path);
    if (!main || main.sha512 !== info.sha512) problems.push(`${update}'s path, ${info.path}, isn't a package in this build with its SHA-512.`);
    return problems;
}

function main([platform, folder], env) {
    if (!Object.hasOwn(PLATFORMS, platform ?? "") || !folder) {
        console.error("Usage: node files.mjs <windows|linux> <folder>");
        process.exit(2);
    }
    const { version } = JSON.parse(fs.readFileSync("package.json", "utf8"));
    const { files, left, problems } = checkBuild({ dist: "dist", platform, version, repository: env.GITHUB_REPOSITORY, yaml: loadYaml(".") });
    for (const { name, size, sha256 } of files) console.log(`${name}  ${size} bytes  sha256 ${sha256}`);
    console.log(`Not attached: ${left.join(", ") || "nothing"}`);
    if (problems.length > 0) {
        for (const problem of problems) console.log(`::error title=Release files::${problem}`);
        process.exit(1);
    }
    const { update } = PLATFORMS[platform];
    console.log(`\n${update}:\n${fs.readFileSync(path.join("dist", update), "utf8")}`);
    fs.mkdirSync(folder, { recursive: true });
    for (const { name } of files) fs.copyFileSync(path.join("dist", name), path.join(folder, name));
    fs.appendFileSync(env.GITHUB_OUTPUT, `${platform}=${JSON.stringify(files.map(({ name, size, sha256 }) => ({ name, size, sha256 })))}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) main(process.argv.slice(2), process.env);
