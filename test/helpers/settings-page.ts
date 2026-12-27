import { expect } from "vitest";

import type FootnotePlugin from "../../src/main";
import { DEFAULT_SETTINGS, FootnotePluginSettingTab } from "../../src/settings";

/** One row, group of rows, or sub-page, as getSettingDefinitions() hands it back. */
export interface DefinitionNode {
    type?: string;
    heading?: string;
    name?: string;
    desc?: string;
    items?: DefinitionNode[];
    visible?: () => boolean;
    control?: { type: string; key: string; disabled?: () => boolean };
}

/** The rows of the Linting settings page, for the default settings with `settings` on top. `linter` says whether the Linter plugin is enabled in the app. */
export function lintingPage(options: { settings?: Partial<FootnotePlugin["settings"]>; linter?: boolean } = {}): DefinitionNode[] {
    const app = { plugins: { plugins: options.linter ? { "obsidian-linter": {} } : {} } };
    const plugin = { settings: { ...DEFAULT_SETTINGS, ...options.settings } } as unknown as FootnotePlugin;
    const tab = new FootnotePluginSettingTab(app as never, plugin);
    // the mocked PluginSettingTab base does no constructor wiring
    Object.assign(tab, { app, plugin });
    const page = (tab.getSettingDefinitions() as DefinitionNode[]).find(
        (item) => item.type === "page" && item.name === "Linting",
    );
    expect(page).toBeDefined();
    return page?.items ?? [];
}
