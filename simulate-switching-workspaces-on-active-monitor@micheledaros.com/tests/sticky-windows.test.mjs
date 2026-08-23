import assert from "node:assert/strict";
import test from "node:test";

import {createExtensionHarness} from "./extension-harness.mjs";

test("manual monitor rotation leaves sticky normal windows in place", {concurrency: false}, async (t) => {
    const harness = await createExtensionHarness({
        windows: [
            {
                name: "sticky",
                monitor: 0,
                workspaceIndex: 2,
                sticky: true,
            },
            {
                name: "ordinary",
                monitor: 0,
                workspaceIndex: 2,
            },
        ],
    });
    t.after(() => harness.destroy());

    harness.switchToNextWorkspaceOnActiveMonitor();

    assert.deepEqual(harness.window("sticky").changes, []);
    assert.deepEqual(harness.window("ordinary").changes, [
        {nextIndex: 1, append: false},
    ]);
});

test("automatic inactive-monitor adjustment leaves sticky normal windows in place", {concurrency: false}, async (t) => {
    const harness = await createExtensionHarness({
        windows: [
            {
                name: "sticky",
                monitor: 1,
                workspaceIndex: 2,
                sticky: true,
            },
            {
                name: "ordinary",
                monitor: 1,
                workspaceIndex: 2,
            },
        ],
    });
    t.after(() => harness.destroy());

    harness.switchToWorkspace(3);

    assert.deepEqual(harness.window("sticky").changes, []);
    assert.deepEqual(harness.window("ordinary").changes, [
        {nextIndex: 1, append: false},
    ]);
});
