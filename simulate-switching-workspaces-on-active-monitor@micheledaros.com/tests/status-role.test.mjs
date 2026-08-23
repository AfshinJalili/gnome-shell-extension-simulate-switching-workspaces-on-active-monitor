import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";

import {createExtensionHarness} from "./extension-harness.mjs";

const UNIQUE_STATUS_ROLE = "simulate-switching-workspaces-on-active-monitor@micheledaros.com";
const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const historicalBaseRevision = "ecd96df2fe8c3ea865c6fa30108a294726211d97";
const extensionSourceInRepository = "simulate-switching-workspaces-on-active-monitor@micheledaros.com/extension.ts";
const duplicateRoleError = "Extension point conflict: there is already a status indicator for role drive-menu";

function readBaseSource() {
    return execFileSync("git", ["show", `${historicalBaseRevision}:${extensionSourceInRepository}`], {
        cwd: repositoryRoot,
        encoding: "utf8",
    });
}

test("historical drive-menu source fails with GNOME's exact duplicate-role error", {concurrency: false}, async (t) => {
    const sourceDirectory = await mkdtemp(join(tmpdir(), "simulate-workspaces-status-role-"));
    const sourcePath = join(sourceDirectory, "extension.ts");
    t.after(() => rm(sourceDirectory, {recursive: true, force: true}));
    await writeFile(sourcePath, readBaseSource());

    await assert.rejects(
        createExtensionHarness({sourcePath, dynamicWorkspaces: true}),
        (error) => {
            assert.equal(error.message, duplicateRoleError);
            return true;
        },
    );
});

test("fixed source registers its extension-specific role beside drive-menu", {concurrency: false}, async (t) => {
    const harness = await createExtensionHarness({dynamicWorkspaces: true});
    t.after(() => harness.destroy());

    assert.deepEqual(harness.statusRoles(), ["drive-menu", UNIQUE_STATUS_ROLE]);
});
