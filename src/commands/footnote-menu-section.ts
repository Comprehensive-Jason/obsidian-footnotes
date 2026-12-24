import type { Menu } from "obsidian";

/** The name of the right-click menu group that holds the plugin's own footnote items. */
export const FOOTNOTE_MENU_SECTION = "footnote";

/** Where the footnote items went before they had a group of their own, and where they still go when Obsidian can't make one. */
const FALLBACK_SECTION = "selection";

/**
 * A menu as Obsidian really builds it. addSections is a real function of
 * every menu, but the plugin API does not list it, so it may be missing.
 */
type MenuWithSections = Menu & { addSections?: (sections: string[]) => unknown };

/**
 * Pick the right-click menu group (a "section" in Obsidian's words) for the
 * plugin's footnote items, so that they sit together just above Obsidian's
 * own "Delete footnote and reference", at the bottom of the menu (Jason's
 * ruling, 2026-12-24).
 *
 * A menu draws its groups in an order Obsidian sets as it builds the menu,
 * with a line between groups. The editor's menu ends with an unnamed group
 * and then "danger", which holds Obsidian's delete item. addSections puts a
 * new group in just before the unnamed one, so the footnote group lands
 * right above "danger"; calling it again for a group it already has changes
 * nothing. A group the menu was never told about would be drawn last, under
 * Obsidian's item, which is why the group is announced first. Where
 * addSections is missing, the items keep their old place in the "selection"
 * group near the top of the menu. (Read in Obsidian 1.15 and 1.16.2's own
 * code, 2026-12-24; pinned by the live checks in 07-rename and 15-delete.)
 */
export function footnoteMenuSection(menu: Menu): string {
    const withSections = menu as MenuWithSections;
    if (typeof withSections.addSections !== "function") return FALLBACK_SECTION;
    withSections.addSections([FOOTNOTE_MENU_SECTION]);
    return FOOTNOTE_MENU_SECTION;
}
