import { usePageDataStore, type Document } from '../pageDataStore';

jest.mock('uuid', () => ({ v4: () => 'test-id' }));

const remoteBody = JSON.stringify({
    root: 'root',
    nodeMap: {
        root: { key: 'root', type: 'root', parent: null, children: ['paragraph'] },
        paragraph: { key: 'paragraph', type: 'paragraph', parent: 'root', children: ['text'] },
        text: { key: 'text', type: 'text', parent: 'paragraph', text: 'Remote article body', format: {} },
    },
    version: 1,
});
const localBody = remoteBody.replace('Remote article body', 'Locally edited article body');
const remoteArticle = {
    ID: 'article-1',
    title: 'Remote title',
    description: 'Remote description',
    editorState: remoteBody,
    author: { username: 'author' },
    keywords: JSON.stringify(['remote']),
    spotlightImage: JSON.stringify({ data: 'remote-image', filename: 'remote.png' }),
    newAuthor: JSON.stringify({ name: 'Remote author', title: 'Architect', linkedin: '' }),
};

function article(updates: Partial<Document> = {}): Document {
    return {
        id: 'article-1',
        title: 'Local title',
        description: 'Local description',
        editorState: null,
        parentId: null,
        authors: ['author'],
        tags: [],
        keywords: ['local'],
        isArticle: true,
        _synced: false,
        ...updates,
    };
}

function response(data: unknown, status = 200): Response {
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: status === 403 ? 'Forbidden' : status === 500 ? 'Internal Server Error' : 'OK',
        json: async () => data,
    } as Response;
}

const originalFetch = global.fetch;
let mockFetch: jest.MockedFunction<typeof fetch>;

function configureRecovery(localArticle: Document, patchResult: Promise<Response> = Promise.resolve(response(null, 204))) {
    usePageDataStore.setState({ documents: [localArticle] });
    mockFetch.mockImplementation(async (url, options) => {
        if (options?.method === 'PATCH') return patchResult;
        if (String(url).includes('/Articles?')) return response({ value: [remoteArticle] });
        if (String(url).includes('/Documents?')) return response({ value: [] });
        throw new Error('Unexpected request in article recovery test');
    });
}

function recoveryPatch(): Record<string, unknown> {
    const request = mockFetch.mock.calls.find(([, options]) => options?.method === 'PATCH');
    expect(request).toBeDefined();
    return JSON.parse(request![1]!.body as string) as Record<string, unknown>;
}

beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockFetch = jest.fn();
    global.fetch = mockFetch;
    localStorage.clear();
    usePageDataStore.setState({
        documents: [],
        activeDocumentId: null,
        openDocumentIds: [],
        backendUrl: 'https://backend.example.test',
        authToken: 'test-token',
        currentUsername: 'author',
        sapToken: 'test-sap-token',
        sessionExpired: false,
        isLoading: false,
        syncError: null,
    });
});

afterEach(() => {
    window.dispatchEvent(new Event('beforeunload'));
    jest.useRealTimers();
    jest.restoreAllMocks();
    global.fetch = originalFetch;
});

describe('article recovery', () => {
    it.each([null, undefined])('preserves remote content for a metadata-only cache with editorState %s', async (editorState) => {
        configureRecovery(article({ editorState }));

        await usePageDataStore.getState().fetchDocuments();
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().documents[0]).toMatchObject({
            title: 'Local title',
            description: 'Local description',
            editorState: remoteBody,
        });
        expect(recoveryPatch()).toMatchObject({ title: 'Local title', editorState: remoteBody });
    });

    it.each([localBody, ''])('retains a present local editor state instead of the remote body', async (editorState) => {
        configureRecovery(article({ editorState }));

        await usePageDataStore.getState().fetchDocuments();
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().documents[0].editorState).toBe(editorState);
        expect(recoveryPatch().editorState).toBe(editorState);
    });

    it('preserves cleared metadata while recovering the remote body', async () => {
        configureRecovery(article({ title: '', description: '', keywords: [], spotlightImage: undefined, newAuthor: undefined }));

        await usePageDataStore.getState().fetchDocuments();
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().documents[0]).toMatchObject({
            title: '', description: '', keywords: [], spotlightImage: undefined, newAuthor: undefined,
        });
        expect(recoveryPatch()).toMatchObject({
            title: '', description: null, keywords: null, spotlightImage: null, newAuthor: null, editorState: remoteBody,
        });
    });

    it('falls back to remote metadata a stale local cache never loaded instead of wiping it', async () => {
        // The persisted local copy predates the keywords field (undefined, not a
        // user clear which would be []), while the remote has keywords. The merge
        // must keep the remote value and not PATCH it away to null.
        configureRecovery(article({ keywords: undefined }));

        await usePageDataStore.getState().fetchDocuments();
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().documents[0].keywords).toEqual(['remote']);
        expect(recoveryPatch().keywords).toBe(JSON.stringify(['remote']));
    });

    it('marks recovery saved only after a successful PATCH', async () => {
        let completePatch!: (value: Response) => void;
        const patchResult = new Promise<Response>((resolve) => { completePatch = resolve; });
        configureRecovery(article(), patchResult);

        await usePageDataStore.getState().fetchDocuments();
        expect(usePageDataStore.getState().documents[0]._synced).toBe(false);

        completePatch(response(null, 204));
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().documents[0]._synced).toBe(true);
        expect(usePageDataStore.getState().sessionExpired).toBe(false);
    });

    it.each([403, 500])('keeps local recovery unsaved when PATCH returns %s', async (status) => {
        configureRecovery(article(), Promise.resolve(response(null, status)));

        await usePageDataStore.getState().fetchDocuments();
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().documents[0]._synced).toBe(false);
        expect(usePageDataStore.getState().sessionExpired).toBe(status === 403);
    });

    it('loads a synced article from the server without sending a recovery PATCH', async () => {
        configureRecovery(article({ _synced: true }));

        await usePageDataStore.getState().fetchDocuments();

        expect(usePageDataStore.getState().documents[0]).toMatchObject({ title: 'Remote title', editorState: remoteBody, _synced: true });
        expect(mockFetch.mock.calls.some(([, options]) => options?.method === 'PATCH')).toBe(false);
    });
});
