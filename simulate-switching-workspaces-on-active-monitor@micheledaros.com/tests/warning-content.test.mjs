import assert from "node:assert/strict";
import {test} from "node:test";
import {createExtensionHarness} from "./extension-harness.mjs";

const warningPrefix = "Switch workspaces on active monitor can't work properly, because of the following issues:\n\n";
const staticWorkspacesProblem = '- The option "Static Workspaces" is not active';
const spanDisplaysProblem = '- The option "Workspaces span displays" is not active';

async function assertWarning(options, expectedProblems) {
    const harness = await createExtensionHarness(options);
    try {
        assert.equal(harness.getWarningText(), `${warningPrefix}${expectedProblems.join("\n")}`);
    } finally {
        harness.dispose();
    }
}

test("static-workspaces-only warning names only the span-displays problem", async () => {
    await assertWarning({
        dynamicWorkspaces: false,
        workspacesOnlyOnPrimary: true,
    }, [spanDisplaysProblem]);
});

test("span-displays-only warning names only the static-workspaces problem", async () => {
    await assertWarning({
        dynamicWorkspaces: true,
        workspacesOnlyOnPrimary: false,
    }, [staticWorkspacesProblem]);
});

test("warning names both independently invalid prerequisites", async () => {
    await assertWarning({
        dynamicWorkspaces: true,
        workspacesOnlyOnPrimary: true,
    }, [staticWorkspacesProblem, spanDisplaysProblem]);
});
