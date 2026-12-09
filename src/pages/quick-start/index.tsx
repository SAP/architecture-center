import React, { useState, useEffect, JSX, useCallback, useRef } from 'react';
import Layout from '@theme/Layout';
import BrowserOnly from '@docusaurus/BrowserOnly';
import styles from './index.module.css';
import { useHistory } from '@docusaurus/router';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import { usePageDataStore, PageMetadata } from '@site/src/store/pageDataStore';
import MetadataFormDialog from '@site/src/components/MetaFormDialog';
import ContentTypeDialog, { ContentType } from '@site/src/components/ContentTypeDialog';
import ArticleFormDialog from '@site/src/components/ArticleFormDialog';
import { useAuth } from '@site/src/context/AuthContext';
import Header from '@site/src/components/CustomHeader/Header';
import { Bar, BusyIndicator, Button, Card, Dialog, FlexBox, Icon, Text, Title } from '@ui5/webcomponents-react';
import useIsMobile from '@site/src/hooks/useIsMobile';

function EditorComponent({ onAddNew, onEditMeta }: { onAddNew: (parentId?: string | null) => void; onEditMeta?: () => void }) {
    const activeDocumentId = usePageDataStore((state) => state.activeDocumentId);

    if (!activeDocumentId) {
        return <div className={styles.noDocumentSelected}>Please select or create a document.</div>;
    }

    return (
        <BrowserOnly>
            {() => {
                const Editor = require('@site/src/components/Editor').default;
                return <Editor key={activeDocumentId} onAddNew={onAddNew} onEditMeta={onEditMeta} />;
            }}
        </BrowserOnly>
    );
}

const initialPageData: PageMetadata = {
    title: '',
    tags: [],
    authors: [],
    contributors: [],
};

function AuthenticatedQuickStartView() {
    const [isContentTypeOpen, setIsContentTypeOpen] = useState(false);
    const [isSubPageCreation, setIsSubPageCreation] = useState(false);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isArticleFormOpen, setIsArticleFormOpen] = useState(false);
    const [isArticleEditMode, setIsArticleEditMode] = useState(false);
    const [sapOnlyDialogOpen, setSapOnlyDialogOpen] = useState(false);
    const [articleFormData, setArticleFormData] = useState<PageMetadata>({ title: '', tags: [], authors: [], contributors: [] });
    const [isEditMode, setIsEditMode] = useState(false);
    const [newDocData, setNewDocData] = useState<PageMetadata>(initialPageData);
    const [currentParentId, setCurrentParentId] = useState<string | null>(null);
    const { documents, addDocument, addArticle, setBackendConfig, fetchDocuments, isLoading, isCreating, getActiveDocument, updateDocument, openDocument } = usePageDataStore();
    const activeDocumentId = usePageDataStore((state) => state.activeDocumentId);
    const sessionExpired = usePageDataStore((state) => state.sessionExpired);
    const history = useHistory();
    const { siteConfig } = useDocusaurusContext();
    const baseUrl = siteConfig.baseUrl;
    const { users, token, sapAuthToken } = useAuth();
    const { expressBackendUrl, backendUrl } = siteConfig.customFields as { expressBackendUrl: string; backendUrl: string };
    const [initialized, setInitialized] = useState(false);
    const isSapAuthenticated = users.github?.isSapEmployee === true || users.sap !== null;
    const pendingActionHandledRef = useRef(false);

    useEffect(() => {
        if (expressBackendUrl && token) {
            const username = users.github?.username || '';
            setBackendConfig(expressBackendUrl, token, username, sapAuthToken);
            if (!initialized) {
                fetchDocuments().then(() => {
                    setInitialized(true);
                });
            }
        }
    }, [expressBackendUrl, token, sapAuthToken, initialized, setBackendConfig, fetchDocuments, users.github]);

    // After init: if no docs → show ContentTypeDialog; if docs exist but none active → open first
    useEffect(() => {
        if (!initialized) return;
        if (documents.length === 0) {
            if (!pendingActionHandledRef.current) {
                setIsContentTypeOpen(true);
            }
            return;
        }
        if (activeDocumentId === null) {
            const firstDoc = documents.find((d) => d.parentId === null && !d.isReadOnly)
                ?? documents.find((d) => d.parentId === null);
            if (firstDoc) openDocument(firstDoc.id);
        }
    }, [initialized, documents, activeDocumentId, openDocument]);

    // On return from SAP SSO: resume the pending "open article" action
    useEffect(() => {
        const pending = sessionStorage.getItem('pendingAction');
        if (!pending) return;
        sessionStorage.removeItem('pendingAction');
        if (pending === 'openArticle') {
            pendingActionHandledRef.current = true;
            if (isSapAuthenticated) {
                setArticleFormData({ title: '', tags: [], authors: [], contributors: [] });
                setIsArticleEditMode(false);
                setIsArticleFormOpen(true);
            } else {
                setSapOnlyDialogOpen(true);
            }
        }
    }, []);

    // Redirect a GitHub-only user through SAP SSO, then resume on return
    const handleSapLogin = useCallback(() => {
        sessionStorage.setItem('pendingAction', 'openArticle');
        const originUri = encodeURIComponent(`${window.location.origin}${window.location.pathname}`);
        window.location.href = `${backendUrl}/user/login?origin_uri=${originUri}&provider=sap`;
    }, [backendUrl]);

    // Re-authenticate after a session expiry WITHOUT forcing the new-article form.
    // The user should land back on whatever they were working on (their existing editor),
    // so we deliberately do NOT set the 'openArticle' pendingAction here.
    const handleSessionReauth = useCallback(() => {
        const originUri = encodeURIComponent(`${window.location.origin}${window.location.pathname}`);
        window.location.href = `${backendUrl}/user/login?origin_uri=${originUri}&provider=sap`;
    }, [backendUrl]);

    const handleAddNew = useCallback((parentId: string | null = null) => {
        const newDocWithAuthor = {
            ...initialPageData,
            authors: users.github ? [users.github.username] : [],
            contributors: users.github ? [users.github.username] : [],
        };
        setNewDocData(newDocWithAuthor);
        setCurrentParentId(parentId);
        setIsEditMode(false);
        if (parentId !== null) {
            setIsSubPageCreation(true);
            const parentDoc = documents.find((d) => d.id === parentId);
            if (parentDoc?.isArticle) {
                setArticleFormData({ title: '', tags: [], authors: [], contributors: [] });
                setIsArticleFormOpen(true);
            } else {
                setIsModalOpen(true);
            }
        } else {
            setIsSubPageCreation(false);
            setIsContentTypeOpen(true);
        }
    }, [users.github, documents]);

    const handleContentTypeSelect = useCallback((type: ContentType) => {
        setIsContentTypeOpen(false);
        if (type === 'ref-arch') {
            const newDocWithAuthor = {
                ...initialPageData,
                authors: users.github ? [users.github.username] : [],
                contributors: users.github ? [users.github.username] : [],
            };
            setNewDocData(newDocWithAuthor);
            setCurrentParentId(null);
            setIsEditMode(false);
            setIsModalOpen(true);
        } else {
            setArticleFormData({ title: '', tags: [], authors: [], contributors: [] });
            setIsArticleFormOpen(true);
        }
    }, [users.github]);

    const handleContentTypeCancel = useCallback(() => {
        if (documents.length === 0) {
            history.push(baseUrl);
            return;
        }
        setIsContentTypeOpen(false);
    }, [history, baseUrl, documents.length]);

    const handleCreate = () => {
        if (isEditMode) {
            const activeDoc = getActiveDocument();
            if (activeDoc) {
                updateDocument(activeDoc.id, {
                    title: newDocData.title,
                    tags: newDocData.tags,
                    description: newDocData.description,
                    contributors: newDocData.contributors,
                });
            }
        } else {
            addDocument(newDocData, currentParentId);
        }
        setIsModalOpen(false);
        setIsSubPageCreation(false);
    };

    const handleCancel = () => {
        setIsModalOpen(false);
        setIsSubPageCreation(false);
        if (documents.length === 0) {
            setIsContentTypeOpen(true);
        }
    };

    const handleArticleCreate = useCallback((newAuthor?: { name: string; title: string; linkedin: string }) => {
        if (newAuthor && users.github?.username) {
            localStorage.setItem(`author_profile_${users.github.username}`, JSON.stringify(newAuthor));
        }
        if (isArticleEditMode) {
            const activeDoc = getActiveDocument();
            if (activeDoc) {
                updateDocument(activeDoc.id, {
                    title: articleFormData.title,
                    tags: articleFormData.tags,
                    description: articleFormData.description,
                    contributors: articleFormData.contributors,
                    keywords: articleFormData.keywords,
                    spotlightImage: articleFormData.spotlightImage,
                    ...(newAuthor ? { newAuthor } : {}),
                });
            }
        } else {
            addArticle({
                title: articleFormData.title,
                description: articleFormData.description || '',
                tags: [],
                keywords: articleFormData.keywords || [],
                spotlightImage: articleFormData.spotlightImage,
                authors: users.github ? [users.github.username] : [],
                contributors: [],
                ...(newAuthor ? { newAuthor } : {}),
            });
        }
        setIsArticleFormOpen(false);
        setIsArticleEditMode(false);
        setIsSubPageCreation(false);
    }, [articleFormData, users.github, addDocument, addArticle, currentParentId, isArticleEditMode, getActiveDocument, updateDocument]);

    const handleArticleCancel = useCallback(() => {
        setIsArticleFormOpen(false);
        setIsArticleEditMode(false);
        setIsSubPageCreation(false);
        if (documents.length === 0) {
            setIsContentTypeOpen(true);
        }
    }, [documents.length]);

    const handleEditMeta = useCallback(() => {
        const activeDoc = getActiveDocument();
        if (!activeDoc) return;

        if (activeDoc.isArticle) {
            setArticleFormData({
                title: activeDoc.title,
                tags: activeDoc.tags,
                authors: activeDoc.authors,
                contributors: activeDoc.contributors || [],
                description: activeDoc.description || '',
                keywords: activeDoc.keywords || [],
                spotlightImage: activeDoc.spotlightImage,
            });
            setIsArticleEditMode(true);
            setIsArticleFormOpen(true);
        } else {
            setNewDocData({
                title: activeDoc.title,
                tags: activeDoc.tags,
                authors: activeDoc.authors,
                contributors: activeDoc.contributors || [],
                description: activeDoc.description || '',
            });
            setIsEditMode(true);
            setIsModalOpen(true);
        }
    }, [getActiveDocument]);

    if (isLoading || !initialized) {
        return (
            <div className={styles.initializingContainer}>
                <BusyIndicator active size="L" text="Initializing Command Center..." />
            </div>
        );
    }

    if (isCreating) {
        return (
            <div className={styles.initializingContainer}>
                <BusyIndicator active size="L" text="Creating document..." />
            </div>
        );
    }

    return (
        <>
            <ContentTypeDialog
                open={isContentTypeOpen}
                onSelect={handleContentTypeSelect}
                onCancel={handleContentTypeCancel}
                isArticleLocked={!isSapAuthenticated}
                onRequestSapLogin={handleSapLogin}
            />
            <Dialog
                open={sapOnlyDialogOpen}
                headerText="SAP account required"
                footer={<Bar endContent={<Button design="Emphasized" onClick={() => {
                    setSapOnlyDialogOpen(false);
                    if (documents.length === 0) {
                        setIsContentTypeOpen(true);
                    }
                }}>OK</Button>} />}
            >
                <Text>Creating an article requires signing in with your SAP account. Please try again using your SAP credentials.</Text>
            </Dialog>
            <Dialog
                open={sessionExpired}
                headerText="Session expired"
                footer={<Bar endContent={<Button design="Emphasized" onClick={handleSessionReauth}>Sign in with SAP</Button>} />}
            >
                <Text>Session expired. Sign in with SAP to continue.</Text>
            </Dialog>
            <ArticleFormDialog
                open={isArticleFormOpen}
                initialData={articleFormData}
                onDataChange={(updates) => setArticleFormData((prev) => ({ ...prev, ...updates }))}
                onSave={handleArticleCreate}
                onCancel={handleArticleCancel}
                isEditMode={isArticleEditMode}
            />
            <MetadataFormDialog
                open={isModalOpen}
                initialData={newDocData}
                onDataChange={(updates) => setNewDocData((prev) => ({ ...prev, ...updates }))}
                onSave={handleCreate}
                onCancel={handleCancel}
                isEditMode={isEditMode}
            />
            <main
                className={styles.pageContainer}
                style={
                    isContentTypeOpen || sapOnlyDialogOpen || (!isSubPageCreation && ((isArticleFormOpen && !isArticleEditMode) || (isModalOpen && !isEditMode)))
                        ? { display: 'none' }
                        : undefined
                }
            >
                <EditorComponent onAddNew={handleAddNew} onEditMeta={handleEditMeta} />
            </main>
        </>
    );
}

function MobileDeviceWarning() {
    const history = useHistory();
    const { siteConfig } = useDocusaurusContext();
    const baseUrl = siteConfig.baseUrl;

    const handleHome = () => {
        history.push(baseUrl);
    };
    return (
        <Dialog open>
            <div className={styles.warningDialogContent}>
                <Icon name="alert" className={styles.warningIcon} />
                <Text>The QuickStart editor is not available for mobiles and tablets.</Text>
                <Button design="Emphasized" onClick={handleHome}>
                    Return to Home
                </Button>
            </div>
        </Dialog>
    );
}

function GitHubLoginRedirect({ loginUrl }: { loginUrl: string }) {
    useEffect(() => {
        window.location.href = loginUrl;
    }, [loginUrl]);

    return (
        <Card
            header={
                <FlexBox className={styles.centeredCardHeader}>
                    <Icon name="locked" />
                    <Title level="H5" wrappingType="None">
                        GitHub Authentication Required
                    </Title>
                </FlexBox>
            }
            className={styles.authCard}
        >
            <div className={styles.authCardContent}>
                <FlexBox alignItems="Center" justifyContent="Center" style={{ marginBottom: '1rem' }}>
                    <BusyIndicator active size="M" />
                </FlexBox>
                <Text>Redirecting to GitHub login...</Text>
                <Text style={{ marginTop: '1rem', color: '#666' }}>
                    If you are not redirected automatically,{' '}
                    <a href={loginUrl} style={{ color: '#0a6ed1' }}>click here</a>.
                </Text>
            </div>
        </Card>
    );
}

export default function QuickStart(): JSX.Element {
    const { siteConfig } = useDocusaurusContext();
    const { users, loading } = useAuth();
    const isMobile = useIsMobile();

    const isGithubAuthenticated = users.github !== null;
    const { expressBackendUrl } = siteConfig.customFields as {
        expressBackendUrl: string;
    };

    if (isMobile) {
        return (
            <Layout>
                <MobileDeviceWarning />
            </Layout>
        );
    }

    if (loading) {
        return (
            <Layout>
                <Header title="Quick Start" subtitle="Loading..." breadcrumbCurrent="Quick Start" />
                <main className={styles.mainContainer}>
                    <FlexBox alignItems="Center" justifyContent="Center" style={{ padding: '2rem' }}>
                        <Text>Checking authentication...</Text>
                    </FlexBox>
                </main>
            </Layout>
        );
    }

    if (!isGithubAuthenticated) {
        const originUri = `${window.location.origin}${siteConfig.baseUrl}quick-start`;
        const loginUrl = `${expressBackendUrl}/user/login?origin_uri=${encodeURIComponent(originUri)}&provider=github`;

        return (
            <Layout>
                <Header
                    title="Quick Start"
                    subtitle="Redirecting to GitHub login..."
                    breadcrumbCurrent="Quick Start"
                />
                <main className={styles.mainContainer}>
                    <GitHubLoginRedirect loginUrl={loginUrl} />
                </main>
            </Layout>
        );
    }

    return (
        <Layout>
            <AuthenticatedQuickStartView />
        </Layout>
    );
}
