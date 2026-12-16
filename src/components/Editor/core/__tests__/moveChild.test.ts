import { moveChild } from '../EditorState';

describe('moveChild', () => {
    it('moves a child down and reports its final index', () => {
        const children = ['a', 'b', 'c', 'd'];

        const entry = moveChild(children, 1, 2, 'table_1');

        expect(children).toEqual(['a', 'c', 'b', 'd']);
        expect(entry).toEqual({ nodeKey: 'b', newParentKey: 'table_1', newIndex: 2 });
    });

    it('moves a child up and reports its final index', () => {
        const children = ['a', 'b', 'c', 'd'];

        const entry = moveChild(children, 2, 0, 'row_1');

        expect(children).toEqual(['c', 'a', 'b', 'd']);
        expect(entry).toEqual({ nodeKey: 'c', newParentKey: 'row_1', newIndex: 0 });
    });

    it('reports the actual (clamped) index when toIndex runs past the end', () => {
        const children = ['a', 'b', 'c'];

        const entry = moveChild(children, 0, 99, 'row_1');

        expect(children).toEqual(['b', 'c', 'a']);
        expect(entry).toEqual({ nodeKey: 'a', newParentKey: 'row_1', newIndex: 2 });
    });

    it('returns null and leaves the array untouched for an out-of-range source (ragged row)', () => {
        const children = ['a', 'b'];

        const entry = moveChild(children, 5, 0, 'row_1');

        expect(entry).toBeNull();
        expect(children).toEqual(['a', 'b']);
    });

    it('is a stable no-op when source and target are the same slot', () => {
        const children = ['a', 'b', 'c'];

        const entry = moveChild(children, 1, 1, 'row_1');

        expect(children).toEqual(['a', 'b', 'c']);
        expect(entry).toEqual({ nodeKey: 'b', newParentKey: 'row_1', newIndex: 1 });
    });
});
