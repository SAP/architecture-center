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
        if (String(url).includes('/Articles?')) return response({ value: localArticle.isArticle ? [remoteArticle] : [] });
        if (String(url).includes('/Documents?')) return response({ value: localArticle.isArticle ? [] : [remoteArticle] });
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
        configureRecovery(article({ spotlightImage: { data: 'local-image', filename: 'local.png' }, newAuthor: { name: 'Local author', title: 'Architect', linkedin: '' } }));
        usePageDataStore.getState().updateDocument('article-1', {
            title: '', description: '', keywords: [], spotlightImage: undefined, newAuthor: undefined,
        }, true);
        // JSON persistence omits undefined values. The clear intent must survive
        // the same round trip as a browser reload.
        usePageDataStore.setState({ documents: JSON.parse(JSON.stringify(usePageDataStore.getState().documents)) });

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

    it('keeps remote image and author metadata missing from an old local cache', async () => {
        configureRecovery(article({ editorState: localBody }));

        await usePageDataStore.getState().fetchDocuments();
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().documents[0]).toMatchObject({
            spotlightImage: JSON.parse(remoteArticle.spotlightImage),
            newAuthor: JSON.parse(remoteArticle.newAuthor),
        });
        expect(recoveryPatch()).toMatchObject({
            spotlightImage: remoteArticle.spotlightImage,
            newAuthor: remoteArticle.newAuthor,
            editorState: localBody,
        });
    });

    it('retains replacement metadata after an earlier clear', async () => {
        configureRecovery(article());
        const store = usePageDataStore.getState();
        store.updateDocument('article-1', { spotlightImage: undefined, newAuthor: undefined }, true);
        const replacement = {
            spotlightImage: { data: 'replacement-image', filename: 'replacement.png' },
            newAuthor: { name: 'Replacement author', title: 'Architect', linkedin: '' },
        };
        store.updateDocument('article-1', replacement, true);

        await store.fetchDocuments();
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().documents[0]).toMatchObject(replacement);
        expect(recoveryPatch()).toMatchObject({
            spotlightImage: JSON.stringify(replacement.spotlightImage),
            newAuthor: JSON.stringify(replacement.newAuthor),
        });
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

    it.each([true, false])('leaves a newer edit unsaved when an older recovery PATCH succeeds (isArticle=%s)', async (isArticle) => {
        let completePatch!: (value: Response) => void;
        const patchResult = new Promise<Response>((resolve) => { completePatch = resolve; });
        configureRecovery(article({ isArticle, editorState: localBody }), patchResult);

        await usePageDataStore.getState().fetchDocuments();
        usePageDataStore.getState().updateDocument('article-1', { title: 'Newer edit' }, true);
        completePatch(response(null, 204));
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().documents[0]).toMatchObject({ title: 'Newer edit', _synced: false });
        expect(recoveryPatch().title).toBe(isArticle ? 'Local title' : 'Remote title');
    });

    it.each([403, 500])('keeps local recovery unsaved when PATCH returns %s', async (status) => {
        configureRecovery(article(), Promise.resolve(response(null, status)));

        await usePageDataStore.getState().fetchDocuments();
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().documents[0]._synced).toBe(false);
        expect(usePageDataStore.getState().sessionExpired).toBe(status === 403);
        expect(usePageDataStore.getState().syncError).toBe('Failed to sync article: ' + (status === 403 ? 'Forbidden' : 'Internal Server Error'));
    });

    it('reports a network failure during recovery and retains local changes', async () => {
        const patchResult = Promise.resolve().then(() => { throw new Error('Network unavailable'); });
        // Attach a handler before fetchDocuments reaches the recovery request.
        void patchResult.catch(() => {});
        configureRecovery(article(), patchResult);

        await usePageDataStore.getState().fetchDocuments();
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().documents[0]._synced).toBe(false);
        expect(usePageDataStore.getState().syncError).toBe('Network unavailable');
    });

    it.each([403, 500])('reports document recovery failure %s without marking it saved', async (status) => {
        configureRecovery(article({ isArticle: false, editorState: localBody }), Promise.resolve(response(null, status)));

        await usePageDataStore.getState().fetchDocuments();
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().documents[0]._synced).toBe(false);
        expect(usePageDataStore.getState().sessionExpired).toBe(status === 403);
        expect(usePageDataStore.getState().syncError).toBe('Failed to sync document: ' + (status === 403 ? 'Forbidden' : 'Internal Server Error'));
    });

    it.each([true, false])('ignores an old recovery failure after newer changes were saved (isArticle=%s)', async (isArticle) => {
        let completeRecovery!: (value: Response) => void;
        const recoveryResult = new Promise<Response>((resolve) => { completeRecovery = resolve; });
        configureRecovery(article({ isArticle, editorState: localBody }), recoveryResult);
        const recoveryImplementation = mockFetch.getMockImplementation()!;
        let patchCount = 0;
        mockFetch.mockImplementation(async (url, options) => {
            if (options?.method === 'PATCH' && ++patchCount > 1) return response(null, 204);
            return recoveryImplementation(url, options);
        });

        await usePageDataStore.getState().fetchDocuments();
        usePageDataStore.getState().updateDocument('article-1', { title: 'Newer saved edit' });
        await jest.advanceTimersByTimeAsync(2000);
        expect(usePageDataStore.getState().documents[0]).toMatchObject({ title: 'Newer saved edit', _synced: true });

        completeRecovery(response(null, 500));
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().syncError).toBeNull();
        expect(usePageDataStore.getState().documents[0]).toMatchObject({ title: 'Newer saved edit', _synced: true });
    });

    it.each([true, false])('leaves newer edits unsaved when a debounced PATCH succeeds (isArticle=%s)', async (isArticle) => {
        let completePatch!: (value: Response) => void;
        const patchResult = new Promise<Response>((resolve) => { completePatch = resolve; });
        configureRecovery(article({ isArticle, editorState: localBody }), patchResult);

        await usePageDataStore.getState().syncDocument('article-1');
        await jest.advanceTimersByTimeAsync(2000);
        expect(recoveryPatch().title).toBe('Local title');
        usePageDataStore.getState().updateDocument('article-1', { title: 'Newer edit' }, true);
        completePatch(response(null, 204));
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().documents[0]).toMatchObject({ title: 'Newer edit', _synced: false });
    });

    it.each([true, false])('ignores an older autosave failure after a newer autosave succeeds (isArticle=%s)', async (isArticle) => {
        let completeOldPatch!: (value: Response) => void;
        const oldPatch = new Promise<Response>((resolve) => { completeOldPatch = resolve; });
        configureRecovery(article({ isArticle, editorState: localBody }));
        mockFetch.mockResolvedValueOnce(oldPatch).mockResolvedValueOnce(response(null, 204));

        await usePageDataStore.getState().syncDocument('article-1');
        await jest.advanceTimersByTimeAsync(2000);
        usePageDataStore.getState().updateDocument('article-1', { title: 'Newer saved edit' });
        await jest.advanceTimersByTimeAsync(2000);
        expect(usePageDataStore.getState().documents[0]._synced).toBe(true);
        completeOldPatch(response(null, 500));
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().syncError).toBeNull();
        expect(usePageDataStore.getState().documents[0]).toMatchObject({ title: 'Newer saved edit', _synced: true });
    });

    it.each([true, false])('retains a newer autosave failure when an older autosave succeeds (isArticle=%s)', async (isArticle) => {
        let completeOldPatch!: (value: Response) => void;
        const oldPatch = new Promise<Response>((resolve) => { completeOldPatch = resolve; });
        configureRecovery(article({ isArticle, editorState: localBody }));
        mockFetch.mockResolvedValueOnce(oldPatch).mockResolvedValueOnce(response(null, 500));

        await usePageDataStore.getState().syncDocument('article-1');
        await jest.advanceTimersByTimeAsync(2000);
        usePageDataStore.getState().updateDocument('article-1', { title: 'Newer unsaved edit' });
        await jest.advanceTimersByTimeAsync(2000);
        const error = 'Failed to sync ' + (isArticle ? 'article' : 'document') + ': Internal Server Error';
        expect(usePageDataStore.getState().syncError).toBe(error);
        const timestamp = usePageDataStore.getState().lastSaveTimestamp;
        completeOldPatch(response(null, 204));
        await jest.advanceTimersByTimeAsync(0);

        expect(usePageDataStore.getState().syncError).toBe(error);
        expect(usePageDataStore.getState().lastSaveTimestamp).toBe(timestamp);
        expect(usePageDataStore.getState().documents[0]).toMatchObject({ title: 'Newer unsaved edit', _synced: false });
    });

    it('loads a synced article from the server without sending a recovery PATCH', async () => {
        configureRecovery(article({ _synced: true }));

        await usePageDataStore.getState().fetchDocuments();

        expect(usePageDataStore.getState().documents[0]).toMatchObject({ title: 'Remote title', editorState: remoteBody, _synced: true });
        expect(mockFetch.mock.calls.some(([, options]) => options?.method === 'PATCH')).toBe(false);
    });
});
