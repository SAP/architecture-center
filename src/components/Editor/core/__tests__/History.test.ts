import { HistoryManager } from '../History';
import { createEmptyState, findFirstTextNode, updateNode } from '../EditorState';
import { EditorState } from '../types';

// EditorCore pushes the state from *before* each change, then applies the
// change. These helpers do the same for a single text node.
const base = createEmptyState();
const textKey = findFirstTextNode(base, base.root)!.key;

const withText = (text: string): EditorState => updateNode(base, textKey, { text });
const textOf = (state: EditorState | undefined): string | undefined =>
    state ? (findFirstTextNode(state, state.root) as { text: string }).text : undefined;

describe('HistoryManager', () => {
    let now: number;
    let history: HistoryManager;
    let current: EditorState;

    // Type one character the way EditorCore does: push, then change
    const type = (chars: string, msBetweenKeys: number) => {
        for (const ch of chars) {
            history.push(current, null);
            current = withText(textOf(current) + ch);
            now += msBetweenKeys;
        }
    };
    const undo = () => {
        const entry = history.undo(current, null);
        if (entry) current = entry.state;
        return textOf(current);
    };
    const redo = () => {
        const entry = history.redo(current, null);
        if (entry) current = entry.state;
        return textOf(current);
    };

    beforeEach(() => {
        now = 1_000_000;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        history = new HistoryManager();
        current = withText('');
        now += 1000;
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('undoes a burst of typing in one step, back to the text before the burst', () => {
        type('hello', 50);
        now += 1000;
        type(' world', 50);
        now += 1000;

        expect(textOf(current)).toBe('hello world');
        expect(undo()).toBe('hello');
        expect(undo()).toBe('');
        expect(redo()).toBe('hello');
        expect(redo()).toBe('hello world');
    });

    it('keeps one step per change when changes are slower than the debounce delay', () => {
        type('abc', 1000);

        expect(undo()).toBe('ab');
        expect(undo()).toBe('a');
        expect(undo()).toBe('');
    });

    it('starts a new step for a change made right after an undo', () => {
        type('a', 1000);
        type('bc', 50);
        expect(undo()).toBe('a');

        now += 20;
        type('x', 20);

        expect(textOf(current)).toBe('ax');
        expect(undo()).toBe('a');
        expect(undo()).toBe('');
    });

    it('starts a new step for a change made right after a redo', () => {
        type('a', 1000);
        type('bc', 50);
        expect(undo()).toBe('a');
        expect(redo()).toBe('abc');

        now += 20;
        type('x', 20);

        expect(textOf(current)).toBe('abcx');
        expect(undo()).toBe('abc');
        expect(undo()).toBe('a');
    });
});
