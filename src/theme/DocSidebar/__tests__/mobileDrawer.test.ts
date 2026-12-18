import { shouldCloseMobileDrawerOnItemClick } from '../mobileDrawer';

// Minimal PropSidebarItem-shaped fixtures (only the fields the helper reads).
const linkItem = { type: 'link', href: '/docs/x', label: 'X' } as any;
const categoryWithHref = { type: 'category', href: '/docs/cat', label: 'Cat', items: [] } as any;
const collapsibleCategory = { type: 'category', label: 'Cat', items: [] } as any;

describe('shouldCloseMobileDrawerOnItemClick', () => {
    describe('when the drawer is open', () => {
        it('closes for a link item (it navigates)', () => {
            expect(shouldCloseMobileDrawerOnItemClick(linkItem, true)).toBe(true);
        });

        it('closes for a category that has its own href (it navigates)', () => {
            expect(shouldCloseMobileDrawerOnItemClick(categoryWithHref, true)).toBe(true);
        });

        it('stays open for a collapsible category without an href (it only expands)', () => {
            expect(shouldCloseMobileDrawerOnItemClick(collapsibleCategory, true)).toBe(false);
        });
    });

    describe('when the drawer is already closed', () => {
        it.each([
            ['link', linkItem],
            ['category with href', categoryWithHref],
            ['collapsible category', collapsibleCategory],
        ])('never toggles for a %s (would wrongly open it)', (_name, item) => {
            expect(shouldCloseMobileDrawerOnItemClick(item, false)).toBe(false);
        });
    });
});
