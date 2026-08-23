import {readFile} from "node:fs/promises";
import {Buffer} from "node:buffer";
import {fileURLToPath} from "node:url";

import ts from "../node_modules/typescript/lib/typescript.js";

const defaultExtensionPath = process.env.EXTENSION_SOURCE_PATH ?? fileURLToPath(new URL("../extension.ts", import.meta.url));
const NEXT_KEYBINDING = "switch-to-next-workspace-on-active-monitor";
const WARNING_STATUS_ROLE = "simulate-switching-workspaces-on-active-monitor@micheledaros.com";
let moduleSerial = 0;

const environment = {
    state: null,
};

class PopupMenu {
    constructor() {
        this.items = [];
    }

    addMenuItem(item) {
        this.items.push(item);
    }
}

class PopupMenuItem {
    constructor() {
        this.label = {
            set_text: (text) => {
                this.text = text;
            },
        };
    }
}

class PopupSeparatorMenuItem {}

class PanelButton {
    constructor() {
        this.menu = new PopupMenu();
        this.destroyed = false;
    }

    add_child() {}

    destroy() {
        this.destroyed = true;
    }
}

class Label {}

class Extension {
    getSettings() {
        return environment.state.settings;
    }
}

class Settings {
    connect(_signal, callback) {
        const id = environment.state.nextMutterListenerId++;
        environment.state.mutterListeners.set(id, callback);
        return id;
    }

    disconnect(id) {
        environment.state.mutterListeners.delete(id);
    }
}

const main = {
    panel: {
        statusArea: new Map(),
        addToStatusArea(role, indicator) {
            if (this.statusArea.has(role)) {
                throw new Error(`Extension point conflict: there is already a status indicator for role ${role}`);
            }
            this.statusArea.set(role, indicator);
        },
    },
    wm: {
        addKeybinding(name, _settings, _flags, _mode, callback) {
            environment.state.keybindings.set(name, callback);
        },
        removeKeybinding(name) {
            environment.state.keybindings.delete(name);
        },
    },
};

const meta = {
    WindowType: {
        NORMAL: "normal",
    },
    KeyBindingFlags: {
        NONE: 0,
    },
    prefs_get_dynamic_workspaces() {
        return environment.state.dynamicWorkspaces;
    },
    prefs_get_workspaces_only_on_primary() {
        return environment.state.workspacesOnlyOnPrimary;
    },
};

const glib = {
    PRIORITY_DEFAULT: 0,
    SOURCE_REMOVE: false,
    timeout_add(_priority, _interval, callback) {
        const id = environment.state.nextSourceId++;
        environment.state.sources.set(id, callback);
        return id;
    },
    source_remove(id) {
        return environment.state.sources.delete(id);
    },
};

const shell = {
    ActionMode: {
        ALL: "all",
    },
};

const clutter = {
    ActorAlign: {
        CENTER: "center",
    },
};

const st = {Label};
const gio = {Settings};
const panelMenu = {Button: PanelButton};
const popupMenu = {
    PopupMenu,
    PopupMenuItem,
    PopupSeparatorMenuItem,
};

globalThis.__extensionTestMocks = {
    Clutter: clutter,
    Shell: shell,
    St: st,
    Meta: meta,
    Gio: gio,
    GLib: glib,
    Main: main,
    PanelMenu: panelMenu,
    PopupMenu: popupMenu,
    Extension,
    gettext: (text) => text,
};

async function loadExtension(extensionPath) {
    const source = await readFile(extensionPath, "utf8");
    const transpiledSource = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
        },
    }).outputText;

    const sourceWithoutImports = transpiledSource
        .split("\n")
        .filter((line) => !line.startsWith("import "))
        .join("\n");

    const mockedModuleSource = `
const Clutter = globalThis.__extensionTestMocks.Clutter;
const Shell = globalThis.__extensionTestMocks.Shell;
const St = globalThis.__extensionTestMocks.St;
const Meta = globalThis.__extensionTestMocks.Meta;
const Gio = globalThis.__extensionTestMocks.Gio;
const GLib = globalThis.__extensionTestMocks.GLib;
const Main = globalThis.__extensionTestMocks.Main;
const PanelMenu = globalThis.__extensionTestMocks.PanelMenu;
const PopupMenu = globalThis.__extensionTestMocks.PopupMenu;
const Extension = globalThis.__extensionTestMocks.Extension;
const _ = globalThis.__extensionTestMocks.gettext;
${sourceWithoutImports}
`;

    return import(`data:text/javascript;base64,${Buffer.from(mockedModuleSource).toString("base64")}#${moduleSerial++}`);
}

function makeWindow(definition) {
    const record = {
        name: definition.name,
        changes: [],
        activations: [],
    };
    const metaWindow = {
        get_meta_window: () => metaWindow,
        get_window_type: () => definition.windowType ?? meta.WindowType.NORMAL,
        get_monitor: () => definition.monitor,
        get_title: () => definition.title ?? definition.name,
        get_workspace: () => ({
            index: () => definition.workspaceIndex,
        }),
        is_on_all_workspaces: () => definition.sticky ?? false,
        change_workspace_by_index: (nextIndex, append) => {
            record.changes.push({nextIndex, append});
            definition.workspaceIndex = nextIndex;
        },
        activate: (timestamp) => {
            record.activations.push(timestamp);
        },
    };
    record.metaWindow = metaWindow;
    record.actor = {
        get_meta_window: () => metaWindow,
    };
    return record;
}

function invokeKeybinding(state, name) {
    const callback = state.keybindings.get(name);
    if (callback === undefined) {
        throw new Error(`Keybinding ${name} was not registered`);
    }
    callback();
}

export async function createExtensionHarness({
    sourcePath = defaultExtensionPath,
    occupiedStatusRoles = ["drive-menu"],
    windows,
    workspaceCount = 4,
    activeWorkspaceIndex = 0,
    focusedMonitor = 0,
    dynamicWorkspaces = false,
    workspacesOnlyOnPrimary = false,
} = {}) {
    const state = {
        dynamicWorkspaces,
        workspacesOnlyOnPrimary,
        workspaceCount,
        activeWorkspaceIndex,
        focusedMonitor,
        settings: {},
        keybindings: new Map(),
        listeners: new Map(),
        nextListenerId: 1,
        mutterListeners: new Map(),
        nextMutterListenerId: 1,
        sources: new Map(),
        nextSourceId: 1,
        windows: (windows ?? []).map(makeWindow),
    };

    environment.state = state;
    main.panel.statusArea = new Map(occupiedStatusRoles.map((role) => [role, {}]));
    global.workspace_manager = {
        get_n_workspaces: () => state.workspaceCount,
        get_active_workspace_index: () => state.activeWorkspaceIndex,
        connect: (_signal, callback) => {
            const id = state.nextListenerId++;
            state.listeners.set(id, callback);
            return id;
        },
        disconnect: (id) => {
            state.listeners.delete(id);
        },
    };
    global.display = {
        get_current_monitor: () => state.focusedMonitor,
    };
    global.get_window_actors = () => state.windows.map((window) => window.actor);
    global.get_current_time = () => 1234;

    const extensionModule = await loadExtension(sourcePath);
    const extension = new extensionModule.default();
    extension.enable();

    return {
        windows: state.windows,
        statusRoles() {
            return [...main.panel.statusArea.keys()];
        },
        getWarningText() {
            const warningMenu = main.panel.statusArea.get(WARNING_STATUS_ROLE);
            const warningItem = warningMenu?.menu.items.at(-1);
            return warningItem?.text ?? null;
        },
        window(name) {
            const window = state.windows.find((candidate) => candidate.name === name);
            if (window === undefined) {
                throw new Error(`Unknown test window ${name}`);
            }
            return window;
        },
        setPrerequisites({dynamicWorkspaces: nextDynamic, workspacesOnlyOnPrimary: nextPrimary} = {}) {
            if (nextDynamic !== undefined) {
                state.dynamicWorkspaces = nextDynamic;
            }
            if (nextPrimary !== undefined) {
                state.workspacesOnlyOnPrimary = nextPrimary;
            }
        },
        switchToNextWorkspaceOnActiveMonitor() {
            invokeKeybinding(state, NEXT_KEYBINDING);
        },
        switchToWorkspace(index) {
            state.activeWorkspaceIndex = index;
            for (const callback of state.listeners.values()) {
                callback();
            }
        },
        flushScheduledFocus() {
            for (const [id, callback] of [...state.sources]) {
                if (!state.sources.has(id)) {
                    continue;
                }
                if (callback() === glib.SOURCE_REMOVE) {
                    state.sources.delete(id);
                }
            }
        },
        destroy() {
            extension.disable();
            if (environment.state === state) {
                environment.state = null;
            }
        },
        dispose() {
            extension.disable();
            if (environment.state === state) {
                environment.state = null;
            }
        },
    };
}
