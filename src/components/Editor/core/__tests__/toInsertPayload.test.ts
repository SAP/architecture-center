import {
    createLinkNode,
    createTableCellNode,
    createTableNode,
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

    // Regression for the table-creation logging path (insertTable): the table
    // INSERT_NODE op is buffered and flushed on a debounce, so adding a row
    // in-place within that window must not retroactively rewrite the queued op.
    it('snapshots a table node so adding a row after logging does not mutate the payload', () => {
        const table = createTableNode(['row_1']);

        const payload = toInsertPayload(table);
        expect(payload.children).toEqual(['row_1']);

        (table.children as string[]).push('row_2');
        expect(payload.children).toEqual(['row_1']);
    });

    it('snapshots column widths before a subsequent in-place resize', () => {
        const table = createTableNode(['row_1']);
        table.colWidths = [120, 240];

        const payload = toInsertPayload(table);
        table.colWidths[0] = 180;
        table.colWidths.push(360);

        expect(payload.colWidths).toEqual([120, 240]);
    });

    it('snapshots text formatting before a subsequent in-place edit', () => {
        const text = createTextNode('SAP BTP', { bold: true });

        const payload = toInsertPayload(text);
        text.format.bold = false;
        text.format.italic = true;

        expect(payload.format).toEqual({ bold: true });
    });

    it('keeps element fields other than parent', () => {
        const link = createLinkNode('https://help.sap.com', ['t1']);

        expect(toInsertPayload(link)).toMatchObject({ type: 'link', url: 'https://help.sap.com' });
    });
});
