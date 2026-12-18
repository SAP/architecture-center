import { createEmptyState, deserializeState, serializeState } from '../EditorState';

// root > paragraph > one text node per entry, like a sentence split by formatting
const stateJson = (texts: Record<string, string>) =>
    JSON.stringify({
        root: 'root',
        nodeMap: {
            root: { key: 'root', type: 'root', parent: null, children: ['p'] },
            p: { key: 'p', type: 'paragraph', parent: 'root', children: Object.keys(texts) },
            ...Object.fromEntries(
                Object.entries(texts).map(([key, text]) => [key, { key, type: 'text', parent: 'p', text, format: {} }])
            ),
        },
        version: 1,
    });

const textOf = (json: string, key: string) => (deserializeState(json)!.nodeMap.get(key) as { text: string }).text;

describe('deserializeState', () => {
    it('keeps spaces at the edges of text nodes', () => {
        const json = stateJson({ a: 'Use the ', b: 'SAP BTP', c: ' cockpit', d: ' ', e: '  indented' });

        expect(textOf(json, 'a')).toBe('Use the ');
        expect(textOf(json, 'c')).toBe(' cockpit');
        expect(textOf(json, 'd')).toBe(' ');
        expect(textOf(json, 'e')).toBe('  indented');
    });

    it('survives a save and reload unchanged', () => {
        const json = stateJson({ a: 'Use the ', b: 'SAP BTP', c: ' cockpit' });
        expect(serializeState(deserializeState(json)!)).toBe(json);
    });

    it('still removes HTML fragment corruption', () => {
        const json = stateJson({ a: 'Hello /head', b: 'Go /body ', c: 'Fine ' });

        expect(textOf(json, 'a')).toBe('Hello');
        expect(textOf(json, 'b')).toBe('Go '); // trailing space was on the original edge, so it is content and kept
        expect(textOf(json, 'c')).toBe('Fine ');
    });

    it('keeps edge spaces on text that also needed cleaning', () => {
        // A node can carry both corruption and a content space that joins it to a
        // neighbour. Cleaning must drop only the artifact, not the edge space.
        const json = stateJson({ a: 'foo', b: ' and /body text', c: 'trailing /head ' });

        expect(textOf(json, 'b')).toBe(' and text');
        expect(textOf(json, 'c')).toBe('trailing ');
    });

    it('keeps separating whitespace when the node contains only an artifact and edge spaces', () => {
        const json = stateJson({ a: 'Use the', b: '/head ', c: 'SAP BTP', d: ' /body\t' });
        const state = deserializeState(json)!;

        expect((state.nodeMap.get('b') as { text: string }).text).toBe(' ');
        expect((state.nodeMap.get('d') as { text: string }).text).toBe(' \t');
        expect(serializeState(deserializeState(serializeState(state))!)).toBe(serializeState(state));
    });

    it('loads an empty state', () => {
        const empty = createEmptyState();
        expect(deserializeState(serializeState(empty))!.nodeMap.size).toBe(empty.nodeMap.size);
    });
});
