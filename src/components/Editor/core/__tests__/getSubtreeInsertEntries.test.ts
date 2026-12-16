import {
    cloneNodeTree,
    createEmptyState,
    createLinkNode,
    createTableCellNode,
    createTableRowNode,
    createTextNode,
    getSubtreeInsertEntries,
} from '../EditorState';
import { EditorNode } from '../types';

// A table row with one cell: "See " + link "the docs"
const buildRow = () => {
    const state = createEmptyState();
    const plain = createTextNode('See ', {});
    const linkText = createTextNode('the docs', {});
    const link = createLinkNode('https://help.sap.com', [linkText.key]);
    const cell = createTableCellNode([plain.key, link.key], false);
    const row = createTableRowNode([cell.key]);
    row.parent = 'table_1';
    cell.parent = row.key;
    plain.parent = cell.key;
    link.parent = cell.key;
    linkText.parent = link.key;
    [plain, linkText, link, cell, row].forEach((node) => state.nodeMap.set(node.key, node as EditorNode));
    return { state, row, cell, plain, link, linkText };
};

describe('getSubtreeInsertEntries', () => {
    it('lists the node and every descendant, parent first, with their positions', () => {
        const { state, row, cell, plain, link, linkText } = buildRow();

        const entries = getSubtreeInsertEntries(state, row.key, 'table_1', 2);

        expect(entries.map(({ nodeKey, parentKey, index }) => [nodeKey, parentKey, index])).toEqual([
            [row.key, 'table_1', 2],
            [cell.key, row.key, 0],
            [plain.key, cell.key, 0],
            [link.key, cell.key, 1],
            [linkText.key, link.key, 0],
        ]);
    });

    it('logs each node without its parent, like the other table insert operations', () => {
        const { state, row, link } = buildRow();

        const entries = getSubtreeInsertEntries(state, row.key, 'table_1', 0);

        entries.forEach(({ node }) => expect(node).not.toHaveProperty('parent'));
        expect(entries.find((entry) => entry.nodeKey === link.key)!.node).toMatchObject({
            key: link.key,
            type: 'link',
            url: 'https://help.sap.com',
        });
    });

    it('describes a duplicated cell so a peer can rebuild the same content', () => {
        const { state, row, cell } = buildRow();
        const copyKey = cloneNodeTree(state, cell.key, row.key)!;

        const entries = getSubtreeInsertEntries(state, copyKey, row.key, 1);

        expect(entries).toHaveLength(4);
        expect(entries[0]).toMatchObject({ nodeKey: copyKey, parentKey: row.key, index: 1 });
        // Every entry points at a parent that is either the row or a node inserted before it
        const known = new Set([row.key]);
        entries.forEach((entry) => {
            expect(known.has(entry.parentKey)).toBe(true);
            known.add(entry.nodeKey);
        });
    });

    it('returns nothing for a key that is not in the state', () => {
        const { state } = buildRow();

        expect(getSubtreeInsertEntries(state, 'missing', 'table_1', 0)).toEqual([]);
    });

    it('snapshots each node\'s children so a later in-place edit cannot rewrite a queued op', () => {
        const { state, row, cell } = buildRow();

        const entries = getSubtreeInsertEntries(state, row.key, 'table_1', 0);
        const rowEntry = entries.find((entry) => entry.nodeKey === row.key)!;
        const cellEntry = entries.find((entry) => entry.nodeKey === cell.key)!;

        // Mutate the live arrays the way a follow-up table op (within the flush
        // debounce window) would — in place, on the same node objects.
        (row.children as string[]).push('late_cell');
        (cell.children as string[]).push('late_text');

        expect(rowEntry.node.children).not.toContain('late_cell');
        expect(cellEntry.node.children).not.toContain('late_text');
    });
});
