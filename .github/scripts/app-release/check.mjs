// The first job of app-release.yml: decides whether the run is a dry run, and
// checks the release before anything is built.
//
// - Only a release being published attaches files. Anything else is a dry run.
// - The release's tag must be package.json's version, and it must be a
//   pre-release exactly when the version has a pre-release part, so Stable is
//   never offered one.
// - The commit must be on one of the branches releases are made from. A dry run
//   only warns, so it can be run from any branch.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/**
 * What the run is, and what's wrong with its release.
 * @param {{ event: string, action: string, dryRun: boolean, tag: string, prerelease: boolean | undefined, version: string }} run
 * prerelease is the release's flag now, or undefined if the release is gone.
 * @returns {{ dryRun: boolean, tag: string, prerelease: boolean, problems: string[] }}
 */
export function checkRelease({ event, action, dryRun, tag, prerelease, version }) {
    const problems = [];
    if (!VERSION.test(version ?? "")) {
        return { dryRun: true, tag: "", prerelease: false, problems: [`package.json's version, ${version}, isn't one a release can have, such as 2.0.0 or 2.0.0-beta.1.`] };
    }
    const expected = version.includes("-");
    if (event !== "release") return { dryRun: true, tag: version, prerelease: expected, problems };

    // A release event of another kind would build again and find the files there.
    if (action !== "published") problems.push(`The release was ${action}. Run this workflow on published only.`);
    if (tag !== version) problems.push(`The release's tag, ${tag}, must be package.json's version, ${version}. Delete the release and its tag, then release again.`);
    if (prerelease === undefined) {
        problems.push("The release isn't there any more.");
    } else if (prerelease !== expected) {
        problems.push(`${expected
            ? `${version} has a pre-release part, so the release must be a pre-release.`
            : `${version} has no pre-release part, so the release mustn't be a pre-release.`} Change it on the release, then run this again.`);
    }
    return { dryRun, tag, prerelease: expected, problems };
}

/**
 * The first of the branches that has the commit, or undefined. Each branch is
 * read as a branch and compared by its commit: a tag can have the same name
 * (2.0.0), and GitHub would compare the tag with itself.
 * @param {{ repository: string, commit: string, branches: string[], api: (path: string) => any }} options
 * api reads a GitHub API path, and gives undefined for one that isn't there.
 * @returns {string | undefined}
 */
export function branchWith({ repository, commit, branches, api }) {
    return branches.find((branch) => {
        const ref = api(`repos/${repository}/git/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`);
        if (ref?.ref !== `refs/heads/${branch}`) return false;
        const status = api(`repos/${repository}/compare/${commit}...${ref.object.sha}`)?.status;
        return status === "identical" || status === "ahead";
    });
}

/** Read a GitHub API path with gh. A 404 gives undefined, and anything else that fails throws. */
function ghApi(apiPath) {
    try {
        return JSON.parse(execFileSync("gh", ["api", apiPath], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] }));
    } catch (error) {
        if (String(error.stderr).includes("HTTP 404")) return undefined;
        throw new Error(`Couldn't read ${apiPath} from GitHub. ${error.stderr ?? error.message}`);
    }
}

function main(env) {
    const { version } = JSON.parse(fs.readFileSync(path.join(env.APP_DIRECTORY, "package.json"), "utf8"));
    const event = env.GITHUB_EVENT_NAME;
    const release = checkRelease({
        event,
        action: env.EVENT_ACTION,
        dryRun: env.DRY_RUN === "true",
        tag: env.RELEASE_TAG,
        // As it is now: a run that's run again still has the event it began with.
        prerelease: event === "release" ? ghApi(`repos/${env.GITHUB_REPOSITORY}/releases/${env.RELEASE_ID}`)?.prerelease : undefined,
        version,
    });
    if (release.problems.length === 0) {
        const branches = env.BRANCHES.split(/\s+/).filter(Boolean);
        const branch = branchWith({ repository: env.GITHUB_REPOSITORY, commit: env.GITHUB_SHA, branches, api: ghApi });
        const missing = `${env.GITHUB_SHA} isn't on a branch releases are made from (${branches.join(", ") || "none given"}).`;
        if (branch) console.log(`${env.GITHUB_SHA} is on ${branch}.`);
        else if (release.dryRun) console.log(`::warning title=Not a release branch::${missing} A release of it would stop here.`);
        else release.problems.push(missing);
    }
    if (release.problems.length > 0) {
        for (const problem of release.problems) console.log(`::error title=Release check::${problem}`);
        process.exit(1);
    }
    console.log(`${release.tag}, a ${release.prerelease ? "pre-release" : "finished release"}.${release.dryRun ? " This is a dry run, so nothing is attached." : ""}`);
    fs.appendFileSync(env.GITHUB_OUTPUT, `dry-run=${release.dryRun}\nprerelease=${release.prerelease}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) main(process.env);
