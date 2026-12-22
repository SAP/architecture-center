import type { PropSidebarItem } from '@docusaurus/plugin-content-docs';

/**
 * Whether clicking a mobile sidebar item should close the drawer.
 *
 * Close only when the drawer is open AND the clicked item actually navigates:
 * a link, or a category that has its own href. A collapsible category without
 * an href just expands/collapses in place, so the drawer must stay open.
 *
 * Pure and dependency-free so it can be unit-tested without the Docusaurus
 * sidebar runtime.
 */
export function shouldCloseMobileDrawerOnItemClick(
    item: PropSidebarItem,
    drawerShown: boolean,
): boolean {
    if (!drawerShown) {
        return false;
    }
    return item.type === 'link' || (item.type === 'category' && Boolean(item.href));
}
