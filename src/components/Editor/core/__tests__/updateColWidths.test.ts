import { updateColWidths } from '../EditorState';

// Widths of a 3-column table where the user resized every column
const widths = [100, 300, 150];

describe('updateColWidths', () => {
    it('keeps the widths of the other columns when a column is deleted', () => {
        expect(updateColWidths(widths, { type: 'delete', index: 0 })).toEqual([300, 150]);
        expect(updateColWidths(widths, { type: 'delete', index: 1 })).toEqual([100, 150]);
        expect(updateColWidths(widths, { type: 'delete', index: 2 })).toEqual([100, 300]);
    });

    it('gives an inserted column no saved width and shifts the columns after it', () => {
        expect(updateColWidths(widths, { type: 'insert', index: 0 })).toEqual([0, 100, 300, 150]);
        expect(updateColWidths(widths, { type: 'insert', index: 2 })).toEqual([100, 300, 0, 150]);
        // Inserting after the last saved width changes nothing
        expect(updateColWidths(widths, { type: 'insert', index: 3 })).toEqual(widths);
    });

    it('moves the width together with the column', () => {
        expect(updateColWidths(widths, { type: 'move', from: 0, to: 1 })).toEqual([300, 100, 150]);
        expect(updateColWidths(widths, { type: 'move', from: 2, to: 1 })).toEqual([100, 150, 300]);
        // A column without a saved width moves into the saved range
        expect(updateColWidths([100, 300], { type: 'move', from: 2, to: 1 })).toEqual([100, 0, 300]);
    });

    it('gives a duplicated column the width of its source', () => {
        expect(updateColWidths(widths, { type: 'duplicate', index: 1 })).toEqual([100, 300, 300, 150]);
        expect(updateColWidths(widths, { type: 'duplicate', index: 2 })).toEqual([100, 300, 150, 150]);
    });

    it('leaves tables without saved widths alone and does not change the input', () => {
        const input = [...widths];
        updateColWidths(input, { type: 'delete', index: 0 });
        expect(input).toEqual(widths);
        expect(updateColWidths(undefined, { type: 'insert', index: 0 })).toBeUndefined();
        expect(updateColWidths([], { type: 'duplicate', index: 0 })).toEqual([]);
    });
});
