import {
    cloneNodeTree,
    createEmptyState,
    createLinkNode,
    createTableCellNode,
    createTextNode,
} from '../EditorState';
import { EditorNode, EditorState } from '../types';

// A table cell like the editor builds it: "See " + link + bold "BTP"
const buildCell = () => {
    const state = createEmptyState();
    const plain = createTextNode('See ', {});
    const linkText = createTextNode('the docs', {});
    const link = createLinkNode('https://help.sap.com', [linkText.key]);
    const bold = createTextNode('BTP', { bold: true });
    const cell = createTableCellNode([plain.key, link.key, bold.key], true);
    cell.parent = 'row_1';
    plain.parent = cell.key;
    link.parent = cell.key;
    linkText.parent = link.key;
    bold.parent = cell.key;
    [plain, linkText, link, bold, cell].forEach((node) => state.nodeMap.set(node.key, node as EditorNode));
    return { state, cellKey: cell.key };
};

// The tree under a node, without keys, so an original and its copy compare equal
type AnyNode = { children?: string[]; format?: Record<string, boolean> };

const shape = (state: EditorState, key: string): unknown => {
    const node: Record<string, unknown> = { ...state.nodeMap.get(key) };
    delete node.key;
    delete node.parent;
    if (Array.isArray(node.children)) node.children = node.children.map((child: string) => shape(state, child));
    return node;
};

const keysUnder = (state: EditorState, key: string): string[] => {
    const node = state.nodeMap.get(key) as AnyNode;
    return [key, ...(node.children || []).flatMap((child) => keysUnder(state, child))];
};

describe('cloneNodeTree', () => {
    it('copies a table cell with its formatted text and links', () => {
        const { state, cellKey } = buildCell();

        const copyKey = cloneNodeTree(state, cellKey, 'row_2')!;

        expect(shape(state, copyKey)).toEqual(shape(state, cellKey));
        expect(shape(state, copyKey)).toMatchObject({
            type: 'tablecell',
            isHeader: true,
            children: [
                { type: 'text', text: 'See ' },
                { type: 'link', url: 'https://help.sap.com', children: [{ type: 'text', text: 'the docs' }] },
                { type: 'text', text: 'BTP', format: { bold: true } },
            ],
        });
    });

    it('gives the copy new keys and parents that point into the copy', () => {
        const { state, cellKey } = buildCell();

        const copyKey = cloneNodeTree(state, cellKey, 'row_2')!;

        const originalKeys = keysUnder(state, cellKey);
        const copyKeys = keysUnder(state, copyKey);
        expect(copyKeys).toHaveLength(originalKeys.length);
        copyKeys.forEach((key) => expect(originalKeys).not.toContain(key));
        expect(state.nodeMap.get(copyKey)!.parent).toBe('row_2');
        copyKeys.slice(1).forEach((key) => expect(copyKeys).toContain(state.nodeMap.get(key)!.parent));
    });

    it('does not share objects with the original', () => {
        const { state, cellKey } = buildCell();
        const before = shape(state, cellKey);

        const copyKey = cloneNodeTree(state, cellKey, 'row_2')!;
        keysUnder(state, copyKey).forEach((key) => {
            const node = state.nodeMap.get(key) as AnyNode;
            if (node.children) node.children.push('extra');
            if (node.format) node.format.italic = true;
        });

        expect(shape(state, cellKey)).toEqual(before);
    });

    it('returns null for a key that is not in the state', () => {
        const { state } = buildCell();
        const size = state.nodeMap.size;

        expect(cloneNodeTree(state, 'missing', 'row_2')).toBeNull();
        expect(state.nodeMap.size).toBe(size);
    });
});
