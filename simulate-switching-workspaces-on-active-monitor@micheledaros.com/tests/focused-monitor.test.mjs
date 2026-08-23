import assert from "node:assert/strict";
import test from "node:test";

import {createExtensionHarness} from "./extension-harness.mjs";

test("automatic workspace adjustment focuses the top normal window on the active monitor", {concurrency: false}, async (t) => {
    const harness = await createExtensionHarness({
        activeWorkspaceIndex: 0,
        focusedMonitor: 0,
        windows: [
            {name: "bottom-active", monitor: 0, workspaceIndex: 1},
            {name: "top-active", monitor: 0, workspaceIndex: 1},
            {name: "inactive-monitor", monitor: 1, workspaceIndex: 2},
            {name: "other-workspace", monitor: 0, workspaceIndex: 0},
        ],
    });
    t.after(() => harness.destroy());

    harness.switchToWorkspace(1);

    assert.deepEqual(harness.window("inactive-monitor").changes, [
        {nextIndex: 3, append: false},
    ]);
    assert.deepEqual(harness.window("top-active").activations, []);

    harness.flushScheduledFocus();

    assert.deepEqual(harness.window("bottom-active").activations, []);
    assert.deepEqual(harness.window("top-active").activations, [1234]);
    assert.deepEqual(harness.window("inactive-monitor").activations, []);
    assert.deepEqual(harness.window("other-workspace").activations, []);
});

test("automatic workspace adjustment safely does nothing without an eligible active-monitor window", {concurrency: false}, async (t) => {
    const harness = await createExtensionHarness({
        activeWorkspaceIndex: 0,
        focusedMonitor: 0,
        windows: [
            {name: "inactive-monitor", monitor: 1, workspaceIndex: 2},
            {name: "other-workspace", monitor: 0, workspaceIndex: 0},
        ],
    });
    t.after(() => harness.destroy());

    harness.switchToWorkspace(1);
    harness.flushScheduledFocus();

    assert.deepEqual(harness.window("inactive-monitor").activations, []);
    assert.deepEqual(harness.window("other-workspace").activations, []);
});

test("manual workspace rotation does not schedule focus restoration", {concurrency: false}, async (t) => {
    const harness = await createExtensionHarness({
        focusedMonitor: 0,
        windows: [
            {name: "active", monitor: 0, workspaceIndex: 1},
        ],
    });
    t.after(() => harness.destroy());

    harness.switchToNextWorkspaceOnActiveMonitor();
    harness.flushScheduledFocus();

    assert.deepEqual(harness.window("active").changes, [
        {nextIndex: 0, append: false},
    ]);
    assert.deepEqual(harness.window("active").activations, []);
});

test("disabling cancels a pending focus restoration", {concurrency: false}, async () => {
    const harness = await createExtensionHarness({
        activeWorkspaceIndex: 0,
        focusedMonitor: 0,
        windows: [
            {name: "active", monitor: 0, workspaceIndex: 1},
        ],
    });

    harness.switchToWorkspace(1);
    harness.destroy();
    harness.flushScheduledFocus();

    assert.deepEqual(harness.window("active").activations, []);
});
