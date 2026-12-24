import type { Menu } from "obsidian";
import { describe, expect, it } from "vitest";

import { FOOTNOTE_MENU_SECTION, footnoteMenuSection } from "../src/commands/footnote-menu-section";

// Where the plugin's right-click items go (Jason's ruling, 2026-12-24): a
// group of their own, right above Obsidian's "Delete footnote and
// reference" at the bottom of the menu. The real menu is checked by the
// live checks in 07-rename and 15-delete; these cover what no live run can
// reach, the Obsidian that has no addSections.

// The editor menu's group order as Obsidian 1.16.2 sets it (shortened), and
// its addSections as read in Obsidian's code: new groups go in just before
// the unnamed group "". Characterization: this copies Obsidian's behaviour
// so the test can show where the group lands.
function fakeMenu() {
    const sections = ["title", "selection", "clipboard", "view", "", "danger"];
    const menu = {
        sections,
        addSections(added: string[]) {
            const fresh = added.filter((name) => !sections.includes(name));
            sections.splice(sections.indexOf(""), 0, ...fresh);
            return menu;
        },
    };
    return menu;
}

describe("the right-click group for the footnote items", () => {
    it("is a group of its own, placed right above Obsidian's danger group", () => {
        const menu = fakeMenu();
        expect(footnoteMenuSection(menu as unknown as Menu)).toBe(FOOTNOTE_MENU_SECTION);
        expect(menu.sections).toEqual(["title", "selection", "clipboard", "view", FOOTNOTE_MENU_SECTION, "", "danger"]);
    });

    it("is announced once when both items ask for it", () => {
        const menu = fakeMenu();
        footnoteMenuSection(menu as unknown as Menu);
        footnoteMenuSection(menu as unknown as Menu);
        expect(menu.sections.filter((name) => name === FOOTNOTE_MENU_SECTION)).toHaveLength(1);
    });

    it("falls back to the selection group on an Obsidian whose menu has no addSections", () => {
        const olderMenu = { sections: ["selection", "", "danger"] };
        expect(footnoteMenuSection(olderMenu as unknown as Menu)).toBe("selection");
        expect(olderMenu.sections).toEqual(["selection", "", "danger"]);
    });
});
