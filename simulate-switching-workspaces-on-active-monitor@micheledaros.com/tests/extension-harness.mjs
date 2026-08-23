import {readFile} from "node:fs/promises";
import {Buffer} from "node:buffer";
import {fileURLToPath} from "node:url";

import ts from "../node_modules/typescript/lib/typescript.js";

const defaultExtensionPath = fileURLToPath(new URL("../extension.ts", import.meta.url));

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
        addKeybinding() {},
        removeKeybinding() {},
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
const gio = {};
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
const Main = globalThis.__extensionTestMocks.Main;
const PanelMenu = globalThis.__extensionTestMocks.PanelMenu;
const PopupMenu = globalThis.__extensionTestMocks.PopupMenu;
const Extension = globalThis.__extensionTestMocks.Extension;
const _ = globalThis.__extensionTestMocks.gettext;
${sourceWithoutImports}
`;

    return import(`data:text/javascript;base64,${Buffer.from(mockedModuleSource).toString("base64")}`);
}

export async function createExtensionHarness({
    sourcePath = defaultExtensionPath,
    occupiedStatusRoles = ["drive-menu"],
    dynamicWorkspaces = true,
    workspacesOnlyOnPrimary = false,
} = {}) {
    const state = {
        dynamicWorkspaces,
        workspacesOnlyOnPrimary,
        settings: {},
    };

    environment.state = state;
    main.panel.statusArea = new Map(occupiedStatusRoles.map((role) => [role, {}]));
    global.workspace_manager = {
        get_n_workspaces: () => 4,
        get_active_workspace_index: () => 0,
        connect: () => 1,
        disconnect: () => {},
    };
    global.get_window_actors = () => [];

    const extensionModule = await loadExtension(sourcePath);
    const extension = new extensionModule.default();
    extension.enable();

    return {
        statusRoles() {
            return [...main.panel.statusArea.keys()];
        },
        destroy() {
            extension.disable();
            if (environment.state === state) {
                environment.state = null;
            }
        },
    };
}
