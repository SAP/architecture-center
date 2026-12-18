import { create } from 'zustand';
import { v4 as uuidv4 } from 'uuid';
import { persist, createJSONStorage, StateStorage } from 'zustand/middleware';
import type { Operation } from '@site/src/components/Editor/core/Operations';

export interface PageMetadata {
    title: string;
    tags: string[];
    authors: string[];
    contributors?: string[];
    description?: string;
    keywords?: string[];
    spotlightImage?: { data: string; filename: string };
}

export interface Document extends PageMetadata {
    id: string;
    editorState: string | null;
    parentId: string | null;
    children?: Document[];
    updatedAt?: string | null;
    // Remote sync status
    _synced?: boolean;
    _remoteId?: string;
    // Read-only flag for contributors (non-authors)
    isReadOnly?: boolean;
    // Dirty flags to track what needs syncing
    _contributorsDirty?: boolean;
    _tagsDirty?: boolean;
    // Persist explicit clears: JSON omits undefined metadata values.
    _spotlightImageCleared?: boolean;
    _newAuthorCleared?: boolean;
    // Content type — derived from which backend table the document came from
    isArticle: boolean;
    // Author profile for new authors not yet in authors.yml — used at publish time
    newAuthor?: { name: string; title: string; linkedin: string };
    keywords?: string[];
    spotlightImage?: { data: string; filename: string };
}

interface PageDataState {
    documents: Document[];
    lastSaveTimestamp: string | null;
    activeDocumentId: string | null;
    openDocumentIds: string[];  // Array of open root document IDs (ref archs)
    isLoading: boolean;
    isCreating: boolean;  // Separate state for document creation
    isSyncing: boolean;
    syncError: string | null;
    backendUrl: string | null;
    authToken: string | null;
    currentUsername: string | null;
    sapToken: string | null;
    sessionExpired: boolean;

    // Getters
    getDocuments: () => Document[];
    getActiveDocument: () => Document | null;
    getRootDocumentId: (docId: string) => string | null;

    // Local actions
    addDocument: (metadata: PageMetadata, parentId?: string | null) => void;
    addArticle: (metadata: PageMetadata) => void;
    updateDocument: (id: string, updates: Partial<Document>, skipRemoteSync?: boolean) => void;
    setActiveDocumentId: (id: string | null) => void;
    openDocument: (id: string) => void;
    closeDocument: (id: string) => void;
    deleteDocument: (id: string) => void;
    resetStore: () => void;

    // Remote sync actions
    setBackendConfig: (backendUrl: string, authToken: string, username: string, sapToken?: string | null) => void;
    fetchDocuments: () => Promise<void>;
    syncDocument: (id: string) => Promise<void>;
    syncOperations: (documentId: string, operations: Operation[]) => Promise<string | null>;
    syncArticleOperations: (articleId: string, operations: Operation[]) => Promise<string | null>;
    createRemoteDocument: (metadata: PageMetadata, parentId?: string | null) => Promise<Document | null>;
    createRemoteArticle: (metadata: PageMetadata) => Promise<Document | null>;
    deleteRemoteDocument: (id: string) => Promise<void>;
}

const safeLocalStorage: StateStorage = {
    getItem: (key) => {
        if (typeof window === 'undefined') {
            return null;
        }
        return localStorage.getItem(key);
    },
    setItem: (key, value) => {
        if (typeof window === 'undefined') {
            return;
        }
        localStorage.setItem(key, value);
    },
    removeItem: (key) => {
        if (typeof window === 'undefined') {
            return;
        }
        localStorage.removeItem(key);
    },
};

// Throttled storage to reduce localStorage writes - writes at most every 2 seconds
let pendingWrite: { key: string; value: string } | null = null;
let writeTimeout: NodeJS.Timeout | null = null;
const STORAGE_THROTTLE_MS = 2000;

const throttledLocalStorage: StateStorage = {
    getItem: (key) => safeLocalStorage.getItem(key),
    setItem: (key, value) => {
        pendingWrite = { key, value };

        if (!writeTimeout) {
            writeTimeout = setTimeout(() => {
                if (pendingWrite) {
                    safeLocalStorage.setItem(pendingWrite.key, pendingWrite.value);
                    pendingWrite = null;
                }
                writeTimeout = null;
            }, STORAGE_THROTTLE_MS);
        }
    },
    removeItem: (key) => safeLocalStorage.removeItem(key),
};

// Flush pending writes immediately (call before page unload)
const flushPendingWrites = () => {
    if (pendingWrite) {
        safeLocalStorage.setItem(pendingWrite.key, pendingWrite.value);
        pendingWrite = null;
    }
    if (writeTimeout) {
        clearTimeout(writeTimeout);
        writeTimeout = null;
    }
};

// Add beforeunload handler to flush writes
if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', flushPendingWrites);
}

const findDocumentById = (docs: Document[], id: string | null): Document | null => {
    if (!id) return null;
    for (const doc of docs) {
        if (doc.id === id) return doc;
        if (doc.children) {
            const found = findDocumentById(doc.children, id);
            if (found) return found;
        }
    }
    return null;
};

// Debounce helper for auto-save
let syncTimeout: NodeJS.Timeout | null = null;
const SYNC_DEBOUNCE_MS = 2000;

export const usePageDataStore = create<PageDataState>()(
    persist(
        (set, get) => ({
            documents: [],
            lastSaveTimestamp: null,
            activeDocumentId: null,
            openDocumentIds: [],
            isLoading: false,
            isCreating: false,
            isSyncing: false,
            syncError: null,
            backendUrl: null,
            authToken: null,
            currentUsername: null,
            sapToken: null,
            sessionExpired: false,

            getDocuments: () => get().documents,

            getActiveDocument: () => {
                const { documents, activeDocumentId } = get();
                const activeDoc = findDocumentById(documents, activeDocumentId);
                return activeDoc ? JSON.parse(JSON.stringify(activeDoc)) : null;
            },

            getRootDocumentId: (docId: string) => {
                const { documents } = get();
                let currentDoc = documents.find(d => d.id === docId);
                if (!currentDoc) return null;
                while (currentDoc.parentId) {
                    const parentDoc = documents.find(d => d.id === currentDoc!.parentId);
                    if (!parentDoc) break;
                    currentDoc = parentDoc;
                }
                return currentDoc.id;
            },

            setActiveDocumentId: (id) => set({ activeDocumentId: id }),

            openDocument: (id: string) => {
                const { documents, openDocumentIds, getRootDocumentId } = get();
                const doc = documents.find(d => d.id === id);
                if (!doc) return;

                // Find root document ID
                const rootId = getRootDocumentId(id);
                if (!rootId) return;

                // Add to open documents if not already open
                const newOpenIds = openDocumentIds.includes(rootId)
                    ? openDocumentIds
                    : [...openDocumentIds, rootId];

                set({
                    openDocumentIds: newOpenIds,
                    activeDocumentId: id,
                });
            },

            closeDocument: (id: string) => {
                const { openDocumentIds, activeDocumentId, getRootDocumentId } = get();

                // Find root document ID
                const rootId = getRootDocumentId(id);
                if (!rootId) return;

                const newOpenIds = openDocumentIds.filter(openId => openId !== rootId);

                // If closing the active document's root, switch to another open doc
                let newActiveId = activeDocumentId;
                if (activeDocumentId) {
                    const activeRootId = getRootDocumentId(activeDocumentId);
                    if (activeRootId === rootId) {
                        // Switch to first remaining open document, or null
                        newActiveId = newOpenIds.length > 0 ? newOpenIds[0] : null;
                    }
                }

                set({
                    openDocumentIds: newOpenIds,
                    activeDocumentId: newActiveId,
                });
            },

            setBackendConfig: (backendUrl, authToken, username, sapToken) => {
                console.log('[PageDataStore] Backend configured:', { backendUrl, hasToken: !!authToken, username });
                set({ backendUrl, authToken, currentUsername: username, sapToken: sapToken ?? null });
            },

            // Fetch all documents from remote
            fetchDocuments: async () => {
                const { backendUrl, authToken, currentUsername, sapToken } = get();
                console.log('[PageDataStore] fetchDocuments called:', { backendUrl, hasToken: !!authToken, currentUsername });
                if (!backendUrl || !authToken) {
                    console.warn('[PageDataStore] Backend not configured, skipping fetch');
                    return;
                }

                set({ isLoading: true, syncError: null });

                try {
                    const [docsResponse, articlesResponse] = await Promise.all([
                        fetch(
                            `${backendUrl}/quickstart/document-service/Documents?$expand=author,contributors($expand=user),tags($expand=tag)`,
                            { headers: { 'Authorization': `Bearer ${authToken}`, 'Content-Type': 'application/json' } }
                        ),
                        fetch(
                            `${backendUrl}/quickstart/document-service/Articles?$expand=author`,
                            { headers: { 'Authorization': `Bearer ${authToken}`, 'Content-Type': 'application/json' } }
                        ),
                    ]);

                    if (!docsResponse.ok) throw new Error(`Failed to fetch documents: ${docsResponse.statusText}`);
                    if (!articlesResponse.ok) throw new Error(`Failed to fetch articles: ${articlesResponse.statusText}`);

                    const docsData = await docsResponse.json();
                    const articlesData = await articlesResponse.json();

                    console.log('[PageDataStore] Fetched documents:', docsData.value?.length || 0, 'documents');
                    console.log('[PageDataStore] Fetched articles:', articlesData.value?.length || 0, 'articles');

                    const remoteDocuments: Document[] = docsData.value.map((doc: any) => {
                        const authorUsername = doc.author?.username;
                        const isAuthor = currentUsername && authorUsername === currentUsername;
                        if (doc.editorState && doc.editorState.includes('/head')) {
                            console.error('[PageDataStore] CORRUPTION DETECTED: /head found in editorState for document:', doc.ID, doc.editorState.substring(0, 500));
                        }
                        return {
                            id: doc.ID,
                            _remoteId: doc.ID,
                            _synced: true,
                            title: doc.title,
                            description: doc.description || '',
                            parentId: doc.parent_ID || null,
                            editorState: doc.editorState || null,
                            authors: authorUsername ? [authorUsername] : [],
                            contributors: doc.contributors?.map((c: any) => c.user?.username).filter(Boolean) || [],
                            tags: doc.tags?.map((t: any) => t.tag?.code).filter(Boolean) || [],
                            isArticle: false,
                            isReadOnly: !isAuthor,
                            updatedAt: doc.modifiedAt || doc.createdAt || null,
                        };
                    });

                    const remoteArticles: Document[] = articlesData.value.map((doc: any) => {
                        const authorUsername = doc.author?.username;
                        const isAuthor = currentUsername && authorUsername === currentUsername;
                        return {
                            id: doc.ID,
                            _remoteId: doc.ID,
                            _synced: true,
                            title: doc.title,
                            description: doc.description || '',
                            parentId: null,
                            editorState: doc.editorState || null,
                            authors: authorUsername ? [authorUsername] : [],
                            contributors: [],
                            tags: [],
                            isArticle: true,
                            isReadOnly: !isAuthor,
                            updatedAt: doc.modifiedAt || doc.createdAt || null,
                            ...(doc.keywords ? { keywords: JSON.parse(doc.keywords) } : {}),
                            ...(doc.spotlightImage ? { spotlightImage: JSON.parse(doc.spotlightImage) } : {}),
                            ...(doc.newAuthor ? { newAuthor: JSON.parse(doc.newAuthor) } : {}),
                        };
                    });

                    // Merge local unsynced changes with remote data for ref-arch docs
                    const mergedDocuments = remoteDocuments.map(remoteDoc => {
                        const localDoc = get().documents.find(d => d.id === remoteDoc.id);
                        if (localDoc && !localDoc._synced && localDoc.editorState) {
                            console.log('[PageDataStore] Preserving local changes for document:', remoteDoc.id);
                            return {
                                ...remoteDoc,
                                editorState: localDoc.editorState,
                                _synced: false,
                            };
                        }
                        return remoteDoc;
                    });

                    // Merge local unsynced changes for articles. Preserve every
                    // locally editable field, including values the user cleared
                    // (empty/undefined), and include metadata-only edits that have
                    // no editorState change — otherwise a reload silently restores
                    // remote title/description/keywords/image over local edits.
                    const mergedArticles = remoteArticles.map(remoteDoc => {
                        const localDoc = get().documents.find(d => d.id === remoteDoc.id);
                        if (localDoc && !localDoc._synced) {
                            console.log('[PageDataStore] Preserving local changes for article:', remoteDoc.id);
                            return {
                                ...remoteDoc,
                                // Fall back to remote when the local field is absent
                                // (undefined), so a stale/partial cache cannot wipe a
                                // value it never loaded. A deliberate clear is still kept:
                                // title/description stay as '' and keywords as [], all of
                                // which are defined and so win over the remote value.
                                title: localDoc.title ?? remoteDoc.title,
                                description: localDoc.description ?? remoteDoc.description,
                                // A metadata-only cache has no local body to recover.
                                editorState: localDoc.editorState ?? remoteDoc.editorState,
                                _synced: false,
                                keywords: localDoc.keywords ?? remoteDoc.keywords,
                                // Missing cache fields use remote values unless a
                                // persisted marker records an intentional clear.
                                spotlightImage: localDoc._spotlightImageCleared ? undefined : localDoc.spotlightImage ?? remoteDoc.spotlightImage,
                                newAuthor: localDoc._newAuthorCleared ? undefined : localDoc.newAuthor ?? remoteDoc.newAuthor,
                                _spotlightImageCleared: localDoc._spotlightImageCleared,
                                _newAuthorCleared: localDoc._newAuthorCleared,
                            };
                        }
                        return remoteDoc;
                    });

                    const allDocuments = [...mergedDocuments, ...mergedArticles];

                    // Also sync any preserved local changes to backend
                    const unsyncedDocs = mergedDocuments.filter(d => !d._synced);
                    if (unsyncedDocs.length > 0) {
                        console.log('[PageDataStore] Syncing', unsyncedDocs.length, 'locally modified documents to backend');
                        unsyncedDocs.forEach(doc => {
                            fetch(
                                `${backendUrl}/quickstart/document-service/Documents(${doc.id})`,
                                {
                                    method: 'PATCH',
                                    headers: {
                                        'Authorization': `Bearer ${authToken}`,
                                        'Content-Type': 'application/json',
                                    },
                                    body: JSON.stringify({
                                        title: doc.title,
                                        description: doc.description || null,
                                        editorState: doc.editorState,
                                    }),
                                }
                            ).then(response => {
                                if (!response.ok) {
                                    if (response.status === 403) set({ sessionExpired: true });
                                    throw new Error(`Failed to sync document: ${response.statusText}`);
                                }
                                console.log('[PageDataStore] Synced local changes for:', doc.id);
                                // Only acknowledge the snapshot sent in this PATCH.
                                // updateDocument replaces it when a newer edit arrives.
                                set(state => ({
                                    documents: state.documents.map(d =>
                                        d === doc ? { ...d, _synced: true } : d
                                    )
                                }));
                            }).catch(err => {
                                console.error('[PageDataStore] Failed to sync local changes:', err);
                                // A newer save may already have recovered this document.
                                // An older failed request must not replace its saved status.
                                if (get().documents.some(d => d.id === doc.id && !d._synced)) {
                                    set({ syncError: err instanceof Error ? err.message : 'Failed to sync document' });
                                }
                            });
                        });
                    }

                    const unsyncedArticles = mergedArticles.filter(d => !d._synced);
                    if (unsyncedArticles.length > 0) {
                        console.log('[PageDataStore] Syncing', unsyncedArticles.length, 'locally modified articles to backend');
                        unsyncedArticles.forEach(doc => {
                            fetch(
                                `${backendUrl}/quickstart/document-service/Articles(${doc.id})`,
                                {
                                    method: 'PATCH',
                                    headers: {
                                        'Authorization': `Bearer ${authToken}`,
                                        'Content-Type': 'application/json',
                                        ...(sapToken ? { 'x-sap-token': sapToken } : {}),
                                    },
                                    body: JSON.stringify({
                                        title: doc.title,
                                        description: doc.description || null,
                                        editorState: doc.editorState,
                                        keywords: doc.keywords?.length ? JSON.stringify(doc.keywords) : null,
                                        spotlightImage: doc.spotlightImage ? JSON.stringify(doc.spotlightImage) : null,
                                        newAuthor: doc.newAuthor ? JSON.stringify(doc.newAuthor) : null,
                                    }),
                                }
                            ).then(response => {
                                if (!response.ok) {
                                    if (response.status === 403) set({ sessionExpired: true });
                                    throw new Error(`Failed to sync article: ${response.statusText}`);
                                }
                                console.log('[PageDataStore] Synced local changes for article:', doc.id);
                                set(state => ({
                                    documents: state.documents.map(d =>
                                        d === doc ? { ...d, _synced: true, _spotlightImageCleared: false, _newAuthorCleared: false } : d
                                    )
                                }));
                            }).catch(err => {
                                console.error('[PageDataStore] Failed to sync local article changes:', err);
                                if (get().documents.some(d => d.id === doc.id && !d._synced)) {
                                    set({ syncError: err instanceof Error ? err.message : 'Failed to sync article' });
                                }
                            });
                        });
                    }

                    set({
                        documents: allDocuments,
                        activeDocumentId: (() => {
                            const prevActiveId = get().activeDocumentId;
                            if (prevActiveId && allDocuments.find(d => d.id === prevActiveId)) {
                                return prevActiveId;
                            }
                            const myDocs = allDocuments.filter(d => d.parentId === null && !d.isReadOnly);
                            if (myDocs.length > 0) return myDocs[0].id;
                            const sharedDocs = allDocuments.filter(d => d.parentId === null && d.isReadOnly);
                            if (sharedDocs.length > 0) return sharedDocs[0].id;
                            return allDocuments.length > 0 ? allDocuments[0].id : null;
                        })(),
                        openDocumentIds: allDocuments.filter(d => d.parentId === null).slice(0, 1).map(d => d.id),
                        isLoading: false,
                        lastSaveTimestamp: new Date().toISOString(),
                    });
                } catch (error) {
                    console.error('Error fetching documents:', error);
                    set({
                        isLoading: false,
                        syncError: error instanceof Error ? error.message : 'Failed to fetch documents',
                    });
                }
            },

            // Sync a single document to remote (debounced auto-save)
            syncDocument: async (id: string) => {
                const { backendUrl, authToken, sapToken, documents } = get();
                console.log('[PageDataStore] syncDocument called:', { id, hasBackend: !!backendUrl, hasToken: !!authToken });
                if (!backendUrl || !authToken) return;

                const doc = findDocumentById(documents, id);
                if (!doc) return;

                // Clear existing timeout
                if (syncTimeout) {
                    clearTimeout(syncTimeout);
                }

                // Debounce the sync
                syncTimeout = setTimeout(async () => {
                    console.log('[PageDataStore] Syncing document to backend:', doc.id);
                    set({ isSyncing: true });

                    // Articles live in a separate backend table — sync them there
                    if (doc.isArticle) {
                        try {
                            const patchResponse = await fetch(
                                `${backendUrl}/quickstart/document-service/Articles(${doc.id})`,
                                {
                                    method: 'PATCH',
                                    headers: {
                                        'Authorization': `Bearer ${authToken}`,
                                        'Content-Type': 'application/json',
                                        ...(sapToken ? { 'x-sap-token': sapToken } : {}),
                                    },
                                    body: JSON.stringify({
                                        title: doc.title,
                                        description: doc.description || null,
                                        editorState: doc.editorState,
                                        keywords: doc.keywords?.length ? JSON.stringify(doc.keywords) : null,
                                        spotlightImage: doc.spotlightImage ? JSON.stringify(doc.spotlightImage) : null,
                                        newAuthor: doc.newAuthor ? JSON.stringify(doc.newAuthor) : null,
                                    }),
                                }
                            );

                            if (!patchResponse.ok) {
                                if (patchResponse.status === 403) set({ sessionExpired: true });
                                throw new Error(`Failed to sync article: ${patchResponse.statusText}`);
                            }

                            set((state) => ({
                                documents: state.documents.map((d) =>
                                    d === doc ? { ...d, _synced: true, _spotlightImageCleared: false, _newAuthorCleared: false } : d
                                ),
                                isSyncing: false,
                                // Stale acknowledgments must preserve the status
                                // of newer edits, including a more recent failure.
                                ...(state.documents.includes(doc) ? {
                                    lastSaveTimestamp: new Date().toISOString(),
                                    syncError: null,
                                } : {}),
                            }));
                        } catch (error) {
                            console.error('Error syncing article:', error);
                            set({
                                isSyncing: false,
                                ...(get().documents.some(d => d.id === doc.id && !d._synced) ? {
                                    syncError: error instanceof Error ? error.message : 'Failed to sync',
                                } : {}),
                            });
                        }
                        return;
                    }

                    try {
                        // 1. PATCH basic document fields (title, description, editorState)
                        const patchResponse = await fetch(
                            `${backendUrl}/quickstart/document-service/Documents(${doc.id})`,
                            {
                                method: 'PATCH',
                                headers: {
                                    'Authorization': `Bearer ${authToken}`,
                                    'Content-Type': 'application/json',
                                },
                                body: JSON.stringify({
                                    title: doc.title,
                                    description: doc.description || null,
                                    editorState: doc.editorState,
                                }),
                            }
                        );

                        if (!patchResponse.ok) {
                            throw new Error(`Failed to sync document: ${patchResponse.statusText}`);
                        }

                        // 2. Call setDocumentContributors action only if contributors changed
                        if (doc._contributorsDirty) {
                            const contributorsResponse = await fetch(
                                `${backendUrl}/quickstart/document-service/setDocumentContributors`,
                                {
                                    method: 'POST',
                                    headers: {
                                        'Authorization': `Bearer ${authToken}`,
                                        'Content-Type': 'application/json',
                                    },
                                    body: JSON.stringify({
                                        documentId: doc.id,
                                        contributorsUsernames: doc.contributors || [],
                                    }),
                                }
                            );

                            if (!contributorsResponse.ok) {
                                console.warn('Failed to sync contributors:', contributorsResponse.statusText);
                            }
                        }

                        // 3. Call setDocumentTags action only if tags changed
                        if (doc._tagsDirty) {
                            const tagsResponse = await fetch(
                                `${backendUrl}/quickstart/document-service/setDocumentTags`,
                                {
                                    method: 'POST',
                                    headers: {
                                        'Authorization': `Bearer ${authToken}`,
                                        'Content-Type': 'application/json',
                                    },
                                    body: JSON.stringify({
                                        documentId: doc.id,
                                        tags: doc.tags || [],
                                    }),
                                }
                            );

                            if (!tagsResponse.ok) {
                                console.warn('Failed to sync tags:', tagsResponse.statusText);
                            }
                        }

                        // Mark as synced and clear dirty flags
                        set((state) => ({
                            documents: state.documents.map((d) =>
                                d === doc ? { ...d, _synced: true, _contributorsDirty: false, _tagsDirty: false } : d
                            ),
                            isSyncing: false,
                            ...(state.documents.includes(doc) ? {
                                lastSaveTimestamp: new Date().toISOString(),
                                syncError: null,
                            } : {}),
                        }));
                    } catch (error) {
                        console.error('Error syncing document:', error);
                        set({
                            isSyncing: false,
                            ...(get().documents.some(d => d.id === doc.id && !d._synced) ? {
                                syncError: error instanceof Error ? error.message : 'Failed to sync',
                            } : {}),
                        });
                    }
                }, SYNC_DEBOUNCE_MS);
            },

            // Sync operations (delta sync) instead of full state
            syncOperations: async (documentId: string, operations: Operation[]): Promise<string | null> => {
                const { backendUrl, authToken, syncDocument } = get();
                if (!backendUrl || !authToken || operations.length === 0) return null;

                set({ isSyncing: true });

                try {
                    // CAP action endpoint - serialize payload for each operation
                    const serializedOps = operations.map(op => ({
                        ...op,
                        payload: typeof op.payload === 'string' ? op.payload : JSON.stringify(op.payload),
                    }));

                    // Debug: Log operations being sent
                    console.log('[PageDataStore] Sending operations:', serializedOps.map(op => ({
                        type: op.type,
                        nodeKey: op.nodeKey,
                        payloadPreview: typeof op.payload === 'string' ? op.payload.substring(0, 200) : op.payload
                    })));

                    const response = await fetch(
                        `${backendUrl}/quickstart/document-service/syncOperations`,
                        {
                            method: 'POST',
                            headers: {
                                'Authorization': `Bearer ${authToken}`,
                                'Content-Type': 'application/json',
                            },
                            body: JSON.stringify({
                                documentId,
                                operations: serializedOps,
                            }),
                        }
                    );

                    if (!response.ok) {
                        throw new Error('Operations sync failed');
                    }

                    const result = await response.json();

                    // Check if operations were actually applied
                    // If appliedCount is 0, the backend state might be invalid - fall back to full sync
                    if (result.appliedCount === 0 && operations.length > 0) {
                        console.warn('[PageDataStore] No operations were applied, falling back to full sync');
                        throw new Error('No operations applied - backend state may be invalid');
                    }

                    console.log('[PageDataStore] syncOperations result:', {
                        lastOpId: result.lastOpId,
                        appliedCount: result.appliedCount,
                        sentCount: operations.length
                    });

                    set({
                        isSyncing: false,
                        lastSaveTimestamp: new Date().toLocaleString(),
                        syncError: null,
                    });

                    return result.lastOpId || null;
                } catch (error) {
                    console.warn('Operation sync failed, falling back to full state sync:', error);
                    // Fallback to full state sync
                    await syncDocument(documentId);
                    set({ isSyncing: false });
                    return null;
                }
            },

            syncArticleOperations: async (articleId: string, operations: Operation[]): Promise<string | null> => {
                const { backendUrl, authToken, sapToken, syncDocument } = get();
                if (!backendUrl || !authToken || operations.length === 0) return null;

                set({ isSyncing: true });

                try {
                    const serializedOps = operations.map(op => ({
                        ...op,
                        payload: typeof op.payload === 'string' ? op.payload : JSON.stringify(op.payload),
                    }));

                    const response = await fetch(
                        `${backendUrl}/quickstart/document-service/syncArticleOperations`,
                        {
                            method: 'POST',
                            headers: {
                                'Authorization': `Bearer ${authToken}`,
                                'Content-Type': 'application/json',
                                ...(sapToken ? { 'x-sap-token': sapToken } : {}),
                            },
                            body: JSON.stringify({
                                articleId,
                                operations: serializedOps,
                            }),
                        }
                    );

                    if (response.status === 403) set({ sessionExpired: true });
                    if (!response.ok) throw new Error('Article operations sync failed');

                    const result = await response.json();

                    if (result.appliedCount === 0 && operations.length > 0) {
                        console.warn('[PageDataStore] No article operations applied, falling back to full sync');
                        throw new Error('No operations applied - backend state may be invalid');
                    }

                    set({
                        isSyncing: false,
                        lastSaveTimestamp: new Date().toLocaleString(),
                        syncError: null,
                    });

                    return result.lastOpId || null;
                } catch (error) {
                    console.warn('Article operation sync failed, falling back to full state sync:', error);
                    await syncDocument(articleId);
                    set({ isSyncing: false });
                    return null;
                }
            },

            // Create a new document on remote
            createRemoteDocument: async (metadata, parentId = null) => {
                const { backendUrl, authToken, openDocumentIds } = get();
                if (!backendUrl || !authToken) {
                    const newDocument: Document = {
                        ...metadata,
                        id: uuidv4(),
                        editorState: null,
                        parentId,
                        isArticle: false,
                        _synced: false,
                    };
                    const newOpenIds = parentId === null
                        ? [...openDocumentIds, newDocument.id]
                        : openDocumentIds;
                    set((state) => ({
                        documents: [...state.documents, newDocument],
                        activeDocumentId: newDocument.id,
                        openDocumentIds: newOpenIds,
                        lastSaveTimestamp: new Date().toLocaleString(),
                    }));
                    return newDocument;
                }

                set({ isCreating: true, syncError: null });

                try {
                    const response = await fetch(
                        `${backendUrl}/quickstart/document-service/createNewDocument`,
                        {
                            method: 'POST',
                            headers: {
                                'Authorization': `Bearer ${authToken}`,
                                'Content-Type': 'application/json',
                            },
                            body: JSON.stringify({
                                title: metadata.title,
                                description: metadata.description || null,
                                parentId: parentId,
                                tags: metadata.tags || [],
                                contributorsUsernames: metadata.contributors || [],
                                editorState: '',
                            }),
                        }
                    );

                    if (!response.ok) {
                        const errorData = await response.json().catch(() => ({}));
                        throw new Error(errorData.error?.message || `Failed to create document: ${response.statusText}`);
                    }

                    const remoteDoc = await response.json();

                    const newDocument: Document = {
                        id: remoteDoc.ID,
                        _remoteId: remoteDoc.ID,
                        _synced: true,
                        title: remoteDoc.title,
                        description: remoteDoc.description || '',
                        parentId: remoteDoc.parent_ID || null,
                        editorState: remoteDoc.editorState || null,
                        authors: remoteDoc.author ? [remoteDoc.author.username] : metadata.authors,
                        contributors: remoteDoc.contributors?.map((c: any) => c.user?.username).filter(Boolean) || [],
                        tags: remoteDoc.tags?.map((t: any) => t.tag?.code).filter(Boolean) || [],
                        isArticle: false,
                    };

                    set((state) => {
                        const newOpenIds = newDocument.parentId === null
                            ? [...state.openDocumentIds, newDocument.id]
                            : state.openDocumentIds;
                        return {
                            documents: [...state.documents, newDocument],
                            activeDocumentId: newDocument.id,
                            openDocumentIds: newOpenIds,
                            lastSaveTimestamp: new Date().toISOString(),
                            isCreating: false,
                        };
                    });

                    return newDocument;
                } catch (error) {
                    console.error('Error creating document:', error);
                    set({
                        isCreating: false,
                        syncError: error instanceof Error ? error.message : 'Failed to create document',
                    });
                    return null;
                }
            },

            // Create a new article on remote
            createRemoteArticle: async (metadata) => {
                const { backendUrl, authToken, sapToken, openDocumentIds } = get();
                if (!backendUrl || !authToken) {
                    const newArticle: Document = {
                        ...metadata,
                        id: uuidv4(),
                        editorState: null,
                        parentId: null,
                        isArticle: true,
                        _synced: false,
                    };
                    set((state) => ({
                        documents: [...state.documents, newArticle],
                        activeDocumentId: newArticle.id,
                        openDocumentIds: [...openDocumentIds, newArticle.id],
                        lastSaveTimestamp: new Date().toLocaleString(),
                    }));
                    return newArticle;
                }

                set({ isCreating: true, syncError: null });

                try {
                    const response = await fetch(
                        `${backendUrl}/quickstart/document-service/createNewArticle`,
                        {
                            method: 'POST',
                            headers: {
                                'Authorization': `Bearer ${authToken}`,
                                'Content-Type': 'application/json',
                                ...(sapToken ? { 'x-sap-token': sapToken } : {}),
                            },
                            body: JSON.stringify({
                                title: metadata.title,
                                description: metadata.description || null,
                                editorState: '',
                                keywords: (metadata as any).keywords?.length ? JSON.stringify((metadata as any).keywords) : null,
                                spotlightImage: (metadata as any).spotlightImage ? JSON.stringify((metadata as any).spotlightImage) : null,
                                newAuthor: (metadata as any).newAuthor ? JSON.stringify((metadata as any).newAuthor) : null,
                            }),
                        }
                    );

                    if (response.status === 403) set({ sessionExpired: true });
                    if (!response.ok) {
                        const errorData = await response.json().catch(() => ({}));
                        throw new Error(errorData.error?.message || `Failed to create article: ${response.statusText}`);
                    }

                    const remoteDoc = await response.json();

                    const newArticle: Document = {
                        id: remoteDoc.ID,
                        _remoteId: remoteDoc.ID,
                        _synced: true,
                        title: remoteDoc.title,
                        description: remoteDoc.description || '',
                        parentId: null,
                        editorState: remoteDoc.editorState || null,
                        authors: remoteDoc.author ? [remoteDoc.author.username] : metadata.authors,
                        contributors: [],
                        tags: [],
                        isArticle: true,
                        ...((metadata as any).keywords?.length ? { keywords: (metadata as any).keywords } : {}),
                        ...((metadata as any).spotlightImage ? { spotlightImage: (metadata as any).spotlightImage } : {}),
                        ...((metadata as any).newAuthor ? { newAuthor: (metadata as any).newAuthor } : {}),
                    };

                    set((state) => ({
                        documents: [...state.documents, newArticle],
                        activeDocumentId: newArticle.id,
                        openDocumentIds: [...state.openDocumentIds, newArticle.id],
                        lastSaveTimestamp: new Date().toISOString(),
                        isCreating: false,
                    }));

                    return newArticle;
                } catch (error) {
                    console.error('Error creating article:', error);
                    set({
                        isCreating: false,
                        syncError: error instanceof Error ? error.message : 'Failed to create article',
                    });
                    return null;
                }
            },

            // Delete document from remote
            deleteRemoteDocument: async (id: string) => {
                const { backendUrl, authToken, sapToken, getRootDocumentId } = get();

                // Get root ID and isArticle before deletion (state is wiped in the set() below)
                const rootId = getRootDocumentId(id);
                const docToDelete = get().documents.find(d => d.id === id);
                const isArticle = docToDelete?.isArticle ?? false;

                // Always delete locally first
                set((state) => {
                    const docsToKeep = state.documents.filter((doc) => doc.id !== id && doc.parentId !== id);
                    // Remove from open tabs if it's a root document being deleted
                    const newOpenIds = rootId
                        ? state.openDocumentIds.filter(openId => openId !== rootId)
                        : state.openDocumentIds;
                    let newActiveId = state.activeDocumentId;
                    if (state.activeDocumentId === id) {
                        // Find the type of the deleted document to avoid jumping editor types
                        const deletedRootDoc = state.documents.find(d => d.id === (rootId || id));
                        const deletedIsArticle = deletedRootDoc?.isArticle;
                        const sameTypeRoots = docsToKeep.filter(d => d.parentId === null && d.isArticle === deletedIsArticle);
                        newActiveId = sameTypeRoots.length > 0 ? sameTypeRoots[0].id : null;
                    }
                    return {
                        documents: docsToKeep,
                        activeDocumentId: newActiveId,
                        openDocumentIds: newOpenIds,
                        lastSaveTimestamp: new Date().toLocaleString(),
                    };
                });

                // Then delete from remote if configured
                if (backendUrl && authToken) {
                    try {
                        const endpoint = isArticle
                            ? `${backendUrl}/quickstart/document-service/Articles(${id})`
                            : `${backendUrl}/quickstart/document-service/Documents(${id})`;
                        const response = await fetch(endpoint, {
                            method: 'DELETE',
                            headers: {
                                'Authorization': `Bearer ${authToken}`,
                                ...(isArticle && sapToken ? { 'x-sap-token': sapToken } : {}),
                            },
                        });

                        if (response.status === 403) set({ sessionExpired: true });
                        if (!response.ok && response.status !== 404) {
                            console.error('Failed to delete from remote:', response.statusText);
                        }
                    } catch (error) {
                        console.error('Error deleting from remote:', error);
                    }
                }
            },

            // Local-only add (for backwards compatibility)
            addDocument: (metadata, parentId = null) => {
                const { createRemoteDocument } = get();
                createRemoteDocument(metadata, parentId);
            },

            addArticle: (metadata) => {
                const { createRemoteArticle } = get();
                createRemoteArticle(metadata);
            },

            // Update document locally and optionally trigger sync
            updateDocument: (id, updates, skipRemoteSync = false) => {
                const { syncDocument, backendUrl, authToken } = get();

                // Track which fields are being updated for dirty flags
                const contributorsDirty = 'contributors' in updates;
                const tagsDirty = 'tags' in updates;

                set((state) => ({
                    documents: state.documents.map((doc) =>
                        doc.id === id ? {
                            ...doc,
                            ...updates,
                            _synced: false,
                            // Set dirty flags if these fields are being updated
                            _contributorsDirty: contributorsDirty || doc._contributorsDirty,
                            _tagsDirty: tagsDirty || doc._tagsDirty,
                            _spotlightImageCleared: 'spotlightImage' in updates ? updates.spotlightImage === undefined : doc._spotlightImageCleared,
                            _newAuthorCleared: 'newAuthor' in updates ? updates.newAuthor === undefined : doc._newAuthorCleared,
                        } : doc
                    ),
                }));

                // Auto-sync to remote if configured and not skipped
                // Skip when delta sync (onSyncOperations) is handling remote sync
                if (!skipRemoteSync && backendUrl && authToken) {
                    syncDocument(id);
                }
            },

            deleteDocument: (id) => {
                const { deleteRemoteDocument } = get();
                deleteRemoteDocument(id);
            },

            resetStore: () => {
                set({
                    documents: [],
                    lastSaveTimestamp: null,
                    activeDocumentId: null,
                    openDocumentIds: [],
                    syncError: null,
                });
            },
        }),
        {
            name: 'docusaurus-editor-content',
            storage: createJSONStorage(() => throttledLocalStorage),
            onRehydrateStorage: () => (state) => {
                if (state) {
                    // Set first document as active if none
                    state.activeDocumentId = state.activeDocumentId || state.documents[0]?.id || null;
                    // Ensure openDocumentIds has at least the first root document
                    if (!state.openDocumentIds || state.openDocumentIds.length === 0) {
                        const firstRoot = state.documents.find(d => d.parentId === null);
                        state.openDocumentIds = firstRoot ? [firstRoot.id] : [];
                    }
                }
            },
            partialize: (state) => ({
                documents: state.documents,
                lastSaveTimestamp: state.lastSaveTimestamp,
                openDocumentIds: state.openDocumentIds,
                activeDocumentId: state.activeDocumentId,
            }),
        }
    )
);
