import {
    createLinkNode,
    createTableCellNode,
    createTextNode,
    toInsertPayload,
} from '../EditorState';

describe('toInsertPayload', () => {
    it('drops the parent back-reference', () => {
        const text = createTextNode('hi', {});
        text.parent = 'cell_1';

        expect(toInsertPayload(text)).not.toHaveProperty('parent');
    });

    it('copies the children array so a later in-place edit does not leak into the payload', () => {
        const cell = createTableCellNode(['t1'], false);

        const payload = toInsertPayload(cell);
        expect(payload.children).toEqual(['t1']);

        (cell.children as string[]).push('t2');
        expect(payload.children).toEqual(['t1']);
    });

    it('keeps element fields other than parent', () => {
        const link = createLinkNode('https://help.sap.com', ['t1']);

        expect(toInsertPayload(link)).toMatchObject({ type: 'link', url: 'https://help.sap.com' });
    });
});
