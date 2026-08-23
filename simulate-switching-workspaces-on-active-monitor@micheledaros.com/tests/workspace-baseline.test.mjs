import assert from "node:assert/strict";
import test from "node:test";

import {createExtensionHarness} from "./extension-harness.mjs";

test("disabled workspace changes refresh the baseline before switching is enabled", {concurrency: false}, async (t) => {
    const harness = await createExtensionHarness({
        dynamicWorkspaces: true,
        windows: [
            {
                name: "inactive-monitor-window",
                monitor: 1,
                workspaceIndex: 2,
            },
        ],
    });
    t.after(() => harness.destroy());

    harness.switchToWorkspace(1);
    harness.switchToWorkspace(2);

    assert.deepEqual(harness.window("inactive-monitor-window").changes, []);

    harness.setPrerequisites({dynamicWorkspaces: false});
    harness.switchToWorkspace(3);

    assert.deepEqual(harness.window("inactive-monitor-window").changes, [
        {nextIndex: 3, append: false},
    ]);
});

test("enabled skipped transitions preserve their full workspace shift", {concurrency: false}, async (t) => {
    const harness = await createExtensionHarness({
        windows: [
            {
                name: "inactive-monitor-window",
                monitor: 1,
                workspaceIndex: 1,
            },
        ],
    });
    t.after(() => harness.destroy());

    harness.switchToWorkspace(2);

    assert.deepEqual(harness.window("inactive-monitor-window").changes, [
        {nextIndex: 3, append: false},
    ]);
});

test("enabled wrap-around transitions retain their existing direction", {concurrency: false}, async (t) => {
    const harness = await createExtensionHarness({
        activeWorkspaceIndex: 3,
        windows: [
            {
                name: "inactive-monitor-window",
                monitor: 1,
                workspaceIndex: 1,
            },
        ],
    });
    t.after(() => harness.destroy());

    harness.switchToWorkspace(0);

    assert.deepEqual(harness.window("inactive-monitor-window").changes, [
        {nextIndex: 2, append: false},
    ]);
});
