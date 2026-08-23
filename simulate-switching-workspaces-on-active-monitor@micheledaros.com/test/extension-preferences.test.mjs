import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {promisify} from "node:util";
import test from "node:test";
import {fileURLToPath, pathToFileURL} from "node:url";
import TypeScript from "typescript";

const packageDirectory = new URL("..", import.meta.url);
const extensionSourceUrl = new URL("../extension.ts", import.meta.url);
const executeFile = promisify(execFile);

class SignalEmitter {
    #nextSignalId = 1;
    #listeners = new Map();

    connect(signal, listener) {
        const signalId = this.#nextSignalId;
        this.#nextSignalId += 1;
        this.#listeners.set(signalId, {signal, listener});
        return signalId;
    }

    disconnect(signalId) {
        this.#listeners.delete(signalId);
    }

    emit(signal) {
        let calls = 0;
        for (const {signal: connectedSignal, listener} of this.#listeners.values()) {
            if (connectedSignal === signal) {
                listener();
                calls += 1;
            }
        }
        return calls;
    }

    listenerCount(signal) {
        return [...this.#listeners.values()].filter((listener) => listener.signal === signal).length;
    }

    totalListenerCount() {
        return this.#listeners.size;
    }
}

const preferences = {
    dynamicWorkspaces: false,
    workspacesOnlyOnPrimary: false,
};

const mutterSettings = [];
const workspaceManager = new SignalEmitter();
workspaceManager.get_n_workspaces = () => 4;
workspaceManager.get_active_workspace_index = () => 0;

class Settings extends SignalEmitter {
    constructor({schema_id: schemaId}) {
        super();
        this.schemaId = schemaId;
        if (schemaId === "org.gnome.mutter") {
            mutterSettings.push(this);
        }
    }
}

class PopupMenu {
    addMenuItem(item) {
        this.items ??= [];
        this.items.push(item);
    }
}

class PanelButton {
    constructor() {
        this.menu = new PopupMenu();
        this.destroyed = false;
    }

    add_child(child) {
        this.child = child;
    }

    destroy() {
        this.destroyed = true;
    }
}

class PopupMenuItem {
    constructor() {
        this.label = {
            text: "",
            set_text: (text) => {
                this.label.text = text;
            },
        };
    }
}

const mocks = {
    Clutter: {ActorAlign: {CENTER: "center"}},
    Gio: {Settings},
    GLib: {
        PRIORITY_DEFAULT: 0,
        SOURCE_REMOVE: false,
        timeout_add: () => 1,
        source_remove: () => false,
    },
    Meta: {
        KeyBindingFlags: {NONE: 0},
        WindowType: {NORMAL: 0},
        prefs_get_dynamic_workspaces: () => preferences.dynamicWorkspaces,
        prefs_get_workspaces_only_on_primary: () => preferences.workspacesOnlyOnPrimary,
    },
    Shell: {ActionMode: {ALL: 0}},
    St: {Label: class Label { constructor(properties) { Object.assign(this, properties); } }},
    Main: {
        panel: {
            addToStatusArea: (name, menu) => {
                mocks.statusAreaAdds.push({name, menu});
            },
        },
        wm: {
            addKeybinding: () => undefined,
            removeKeybinding: () => undefined,
        },
    },
    PanelMenu: {Button: PanelButton},
    PopupMenu: {
        PopupMenu,
        PopupMenuItem,
        PopupSeparatorMenuItem: class PopupSeparatorMenuItem {},
    },
    Extension: class Extension {
        getSettings() {
            return new Settings({schema_id: "extension"});
        }
    },
    gettext: (text) => text,
    statusAreaAdds: [],
};

globalThis.__gnomeMocks = mocks;
globalThis.global = {
    display: {get_current_monitor: () => 0},
    get_window_actors: () => [],
    workspace_manager: workspaceManager,
};

function resetMocks() {
    preferences.dynamicWorkspaces = false;
    preferences.workspacesOnlyOnPrimary = false;
    mutterSettings.length = 0;
    mocks.statusAreaAdds.length = 0;
    while (workspaceManager.totalListenerCount() > 0) {
        // Each extension under test must remove its own listener before reset.
        throw new Error("workspace listener leaked from a previous test");
    }
}

function changeMutterPreference(settings, key, value) {
    if (key === "dynamic-workspaces") {
        preferences.dynamicWorkspaces = value;
    } else if (key === "workspaces-only-on-primary") {
        preferences.workspacesOnlyOnPrimary = value;
    } else {
        throw new Error(`Unexpected Mutter preference: ${key}`);
    }
    return settings.emit(`changed::${key}`);
}

async function loadExtension() {
    const source = process.env.EXTENSION_SOURCE_REF === undefined
        ? await readFile(extensionSourceUrl, "utf8")
        : (await executeFile("git", [
            "show",
            `${process.env.EXTENSION_SOURCE_REF}:simulate-switching-workspaces-on-active-monitor@micheledaros.com/extension.ts`,
        ], {cwd: fileURLToPath(packageDirectory)})).stdout;
    const sourceWithMocks = source
        .replace('import Clutter from "gi://Clutter";', "const Clutter = globalThis.__gnomeMocks.Clutter;")
        .replace('import Shell from "gi://Shell";', "const Shell = globalThis.__gnomeMocks.Shell;")
        .replace('import St from "gi://St";', "const St = globalThis.__gnomeMocks.St;")
        .replace('import Meta from "gi://Meta";', "const Meta = globalThis.__gnomeMocks.Meta;")
        .replace('import Gio from "gi://Gio";', "const Gio = globalThis.__gnomeMocks.Gio;")
        .replace('import GLib from "gi://GLib";', "const GLib = globalThis.__gnomeMocks.GLib;")
        .replace('import * as Main from "resource:///org/gnome/shell/ui/main.js";', "const Main = globalThis.__gnomeMocks.Main;")
        .replace('import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";', "const PanelMenu = globalThis.__gnomeMocks.PanelMenu;")
        .replace('import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";', "const PopupMenu = globalThis.__gnomeMocks.PopupMenu;")
        .replace('import {Extension} from "resource:///org/gnome/shell/extensions/extension.js";', "const {Extension} = globalThis.__gnomeMocks;")
        .replace('import {gettext as _} from "gettext";', "const {gettext: _} = globalThis.__gnomeMocks;");
    const result = TypeScript.transpileModule(sourceWithMocks, {
        compilerOptions: {
            module: TypeScript.ModuleKind.ESNext,
            target: TypeScript.ScriptTarget.ES2022,
        },
        fileName: "extension.ts",
    });
    const temporaryDirectory = await mkdtemp(join(tmpdir(), "extension-preferences-"));
    const extensionModulePath = join(temporaryDirectory, "extension.mjs");
    await writeFile(extensionModulePath, result.outputText);
    try {
        return await import(`${pathToFileURL(extensionModulePath).href}?${Date.now()}-${Math.random()}`);
    } finally {
        await rm(temporaryDirectory, {recursive: true, force: true});
    }
}

test("Mutter preference changes refresh the warning without a workspace switch", {concurrency: false}, async () => {
    resetMocks();
    const {default: SwitchWorkspacesExtension} = await loadExtension();
    const extension = new SwitchWorkspacesExtension();
    extension.enable();
    try {
        assert.equal(mutterSettings.length, 1);
        assert.equal(mutterSettings[0].schemaId, "org.gnome.mutter");
        assert.equal(mocks.statusAreaAdds.length, 0);
        assert.equal(workspaceManager.listenerCount("active-workspace-changed"), 1);

        assert.equal(changeMutterPreference(mutterSettings[0], "dynamic-workspaces", true), 1);
        assert.equal(mocks.statusAreaAdds.length, 1);
        assert.match(mocks.statusAreaAdds[0].menu.menu.items[1].label.text, /Static Workspaces/);

        assert.equal(changeMutterPreference(mutterSettings[0], "workspaces-only-on-primary", true), 1);
        assert.equal(mocks.statusAreaAdds.length, 1);
        assert.match(mocks.statusAreaAdds[0].menu.menu.items[1].label.text, /Workspaces span displays/);

        assert.equal(changeMutterPreference(mutterSettings[0], "dynamic-workspaces", false), 1);
        assert.doesNotMatch(mocks.statusAreaAdds[0].menu.menu.items[1].label.text, /Static Workspaces/);

        assert.equal(changeMutterPreference(mutterSettings[0], "workspaces-only-on-primary", false), 1);
        assert.equal(mocks.statusAreaAdds[0].menu.destroyed, true);
    } finally {
        extension.disable();
    }
});

test("Mutter listeners are removed on disable and not duplicated after re-enable", {concurrency: false}, async () => {
    resetMocks();
    const {default: SwitchWorkspacesExtension} = await loadExtension();
    const extension = new SwitchWorkspacesExtension();
    extension.enable();

    const firstMutterSettings = mutterSettings[0];
    assert.equal(firstMutterSettings.totalListenerCount(), 2);
    extension.disable();
    assert.equal(firstMutterSettings.totalListenerCount(), 0);
    assert.equal(workspaceManager.totalListenerCount(), 0);
    assert.equal(changeMutterPreference(firstMutterSettings, "dynamic-workspaces", true), 0);
    assert.equal(mocks.statusAreaAdds.length, 0);

    extension.enable();
    const secondMutterSettings = mutterSettings[1];
    assert.equal(secondMutterSettings.totalListenerCount(), 2);
    assert.equal(workspaceManager.listenerCount("active-workspace-changed"), 1);
    assert.equal(changeMutterPreference(secondMutterSettings, "dynamic-workspaces", true), 1);
    assert.equal(mocks.statusAreaAdds.length, 1);

    extension.disable();
    assert.equal(secondMutterSettings.totalListenerCount(), 0);
    assert.equal(workspaceManager.totalListenerCount(), 0);
});
