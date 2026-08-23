import {readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import ts from "typescript";

const extensionSourceUrl = new URL("../extension.ts", import.meta.url);
let moduleSerial = 0;

class MockLabel {
    constructor({text = ""} = {}) {
        this.text = text;
    }

    set_text(text) {
        this.text = text;
    }
}

class MockPopupMenu {
    constructor() {
        this.items = [];
    }

    addMenuItem(item) {
        this.items.push(item);
    }
}

class MockPopupSeparatorMenuItem {}

class MockPopupMenuItem {
    constructor(text) {
        this.label = new MockLabel({text});
    }
}

class MockPanelButton {
    constructor(_angle, name) {
        this.name = name;
        this.menu = new MockPopupMenu();
        this.children = [];
        this.destroyed = false;
    }

    add_child(child) {
        this.children.push(child);
    }

    destroy() {
        this.destroyed = true;
    }
}

class MockExtension {
    getSettings() {
        return {};
    }
}

function makeMocks({dynamicWorkspaces, workspacesOnlyOnPrimary}) {
    const statusArea = new Map();
    const keybindings = new Map();
    const workspaceListeners = new Map();
    let nextListenerId = 1;

    const workspaceManager = {
        connect(_signal, callback) {
            const listenerId = nextListenerId++;
            workspaceListeners.set(listenerId, callback);
            return listenerId;
        },
        disconnect(listenerId) {
            workspaceListeners.delete(listenerId);
        },
        get_n_workspaces() {
            return 1;
        },
        get_active_workspace_index() {
            return 0;
        },
    };

    const globalObject = {
        display: {
            get_current_monitor() {
                return 0;
            },
        },
        get_window_actors() {
            return [];
        },
        workspace_manager: workspaceManager,
    };

    const main = {
        panel: {
            addToStatusArea(role, menu) {
                statusArea.set(role, menu);
            },
        },
        wm: {
            addKeybinding(name, _settings, _flags, _mode, callback) {
                keybindings.set(name, callback);
            },
            removeKeybinding(name) {
                keybindings.delete(name);
            },
        },
    };

    return {
        Clutter: {
            ActorAlign: {
                CENTER: "center",
            },
        },
        Gio: {},
        Main: main,
        Meta: {
            KeyBindingFlags: {
                NONE: 0,
            },
            WindowType: {
                NORMAL: 0,
            },
            prefs_get_dynamic_workspaces() {
                return dynamicWorkspaces;
            },
            prefs_get_workspaces_only_on_primary() {
                return workspacesOnlyOnPrimary;
            },
        },
        PanelMenu: {
            Button: MockPanelButton,
        },
        PopupMenu: {
            PopupMenu: MockPopupMenu,
            PopupMenuItem: MockPopupMenuItem,
            PopupSeparatorMenuItem: MockPopupSeparatorMenuItem,
        },
        Shell: {
            ActionMode: {
                ALL: "all",
            },
        },
        Extension: MockExtension,
        gettext: (text) => text,
        globalObject,
        keybindings,
        statusArea,
        workspaceListeners,
    };
}

function transpileExtension(source) {
    const transpiled = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
        },
        fileName: fileURLToPath(extensionSourceUrl),
        reportDiagnostics: true,
    });

    const diagnostics = transpiled.diagnostics ?? [];
    if (diagnostics.length > 0) {
        throw new Error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
            getCanonicalFileName: (fileName) => fileName,
            getCurrentDirectory: () => process.cwd(),
            getNewLine: () => "\n",
        }));
    }

    return transpiled.outputText;
}

function bindMocks(transpiledSource) {
    const bindings = [
        ["import Clutter from \"gi://Clutter\";", "const Clutter = globalThis.__extensionHarness.Clutter;"],
        ["import Shell from \"gi://Shell\";", "const Shell = globalThis.__extensionHarness.Shell;"],
        ["import St from \"gi://St\";", "const St = {Label: globalThis.__extensionHarness.Label};"],
        ["import Meta from \"gi://Meta\";", "const Meta = globalThis.__extensionHarness.Meta;"],
        ["import Gio from \"gi://Gio\";", "const Gio = globalThis.__extensionHarness.Gio;"],
        ["import * as Main from \"resource:///org/gnome/shell/ui/main.js\";", "const Main = globalThis.__extensionHarness.Main;"],
        ["import * as PanelMenu from \"resource:///org/gnome/shell/ui/panelMenu.js\";", "const PanelMenu = globalThis.__extensionHarness.PanelMenu;"],
        ["import * as PopupMenu from \"resource:///org/gnome/shell/ui/popupMenu.js\";", "const PopupMenu = globalThis.__extensionHarness.PopupMenu;"],
        ["import { Extension } from \"resource:///org/gnome/shell/extensions/extension.js\";", "const {Extension} = globalThis.__extensionHarness;"],
        ["import { gettext as _ } from \"gettext\";", "const _ = globalThis.__extensionHarness.gettext;"],
    ];

    let boundSource = transpiledSource;
    for (const [importStatement, replacement] of bindings) {
        if (!boundSource.includes(importStatement)) {
            continue;
        }
        boundSource = boundSource.replace(importStatement, replacement);
    }

    if (/\bimport\s/.test(boundSource)) {
        throw new Error("The extension harness did not bind every extension import");
    }

    return boundSource;
}

export async function createExtensionHarness(options) {
    const {
        dynamicWorkspaces = true,
        workspacesOnlyOnPrimary = true,
    } = options;
    const mocks = makeMocks({dynamicWorkspaces, workspacesOnlyOnPrimary});
    const source = await readFile(extensionSourceUrl, "utf8");
    const boundSource = bindMocks(transpileExtension(source));
    const previousHarness = globalThis.__extensionHarness;
    const previousGlobal = globalThis.global;

    globalThis.__extensionHarness = {
        ...mocks,
        Label: MockLabel,
    };
    globalThis.global = mocks.globalObject;

    let extension;
    try {
        const moduleUrl = `data:text/javascript;charset=utf-8,${encodeURIComponent(boundSource)}#${moduleSerial++}`;
        const extensionModule = await import(moduleUrl);
        extension = new extensionModule.default();
        extension.enable();
    } catch (error) {
        globalThis.__extensionHarness = previousHarness;
        globalThis.global = previousGlobal;
        throw error;
    }

    return {
        getWarningText() {
            const warningMenu = mocks.statusArea.get("drive-menu");
            if (warningMenu === undefined) {
                return null;
            }
            const warningItem = warningMenu.menu.items.at(-1);
            return warningItem?.label?.text ?? null;
        },
        mocks,
        dispose() {
            extension.disable();
            globalThis.__extensionHarness = previousHarness;
            globalThis.global = previousGlobal;
        },
    };
}
