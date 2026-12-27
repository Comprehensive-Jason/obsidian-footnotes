import FootnotePlugin from "../../src/main";

/** A real plugin object whose data.json holds `data`: call its loadSettings() to read it. */
export function pluginWithSavedData(data: Record<string, unknown>): FootnotePlugin {
    const plugin = new (FootnotePlugin as unknown as new () => FootnotePlugin)();
    plugin.loadData = () => Promise.resolve(data);
    plugin.saveData = () => Promise.resolve();
    return plugin;
}
