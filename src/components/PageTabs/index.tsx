import React, { useState, useEffect } from 'react';
import '@ui5/webcomponents-icons/dist/AllIcons';
import { usePageDataStore, Document } from '@site/src/store/pageDataStore';
import { Plus, Eye, ChevronDown } from 'lucide-react';
import styles from './index.module.css';

interface PageTabsProps {
    onAddNew?: (parentId: string | null) => void;
}

// Persists expand state across Editor remounts (Editor uses key={activeDocumentId})
let _raExpanded = false;
let _articleExpanded = false;

const PageTabs: React.FC<PageTabsProps> = ({ onAddNew }) => {
    const { documents, activeDocumentId, openDocument } = usePageDataStore();
    const [raExpanded, setRaExpanded] = useState(() => _raExpanded);
    const [articleExpanded, setArticleExpanded] = useState(() => _articleExpanded);

    const toggleRa = () => { _raExpanded = !raExpanded; setRaExpanded(!raExpanded); };
    const toggleArticle = () => { _articleExpanded = !articleExpanded; setArticleExpanded(!articleExpanded); };

    // Expand the section of the active document on load; never auto-collapse the other.
    // Depend on the active doc's id and type only — not the whole `documents` array,
    // which changes on every editor keystroke and would re-expand a section the user
    // just collapsed.
    const activeDoc = documents.find((d) => d.id === activeDocumentId);
    const activeDocId = activeDoc?.id;
    const activeIsArticle = activeDoc?.isArticle;
    useEffect(() => {
        if (!activeDocId) return;
        if (activeIsArticle) {
            _articleExpanded = true;
            setArticleExpanded(true);
        } else {
            _raExpanded = true;
            setRaExpanded(true);
        }
    }, [activeDocId, activeIsArticle]);

    const renderDocumentTree = (doc: Document) => {
        const children = documents.filter((child) => child.parentId === doc.id);
        
        const canAddSubPage = onAddNew && !doc.isReadOnly && !doc.isArticle;
        const documentTitle = doc.title || 'Untitled Page';
        const isActive = doc.id === activeDocumentId;

        return (
            <div key={doc.id}>
                <div
                    className={`${styles.navItem} ${!doc.parentId ? styles.rootItem : ''} ${
                        isActive ? styles.active : ''
                    } ${doc.isReadOnly ? styles.readOnlyItem : ''}`}
                >
                    <button
                        type="button"
                        className={styles.documentButton}
                        onClick={() => openDocument(doc.id)}
                        aria-current={isActive ? 'page' : undefined}
                        aria-label={`Open ${documentTitle}${doc.isReadOnly ? ' (view only)' : ''}`}
                    >
                        <span className={styles.itemTitle} title={documentTitle}>
                            {documentTitle}
                        </span>
                        {doc.isReadOnly && !doc.parentId && (
                            <Eye
                                size={14}
                                className={styles.viewOnlyIcon}
                                aria-hidden="true"
                                focusable="false"
                            />
                        )}
                    </button>
                    {canAddSubPage && (
                        <button
                            type="button"
                            className={styles.addSubPageButton}
                            onClick={() => onAddNew(doc.id)}
                            aria-label={`Add sub-page to ${documentTitle}`}
                            title="Add sub-page"
                        >
                            <Plus size={18} aria-hidden="true" focusable="false" />
                        </button>
                    )}
                </div>
                {children.length > 0 && (
                    <ul className={styles.childrenList}>
                        {children.map((child) => (
                            <li key={child.id}>{renderDocumentTree(child)}</li>
                        ))}
                    </ul>
                )}
            </div>
        );
    };

    const rootDocs = documents.filter((d) => d.parentId === null);
    const myRaDocs = rootDocs.filter((d) => !d.isReadOnly && !d.isArticle);
    const sharedRaDocs = rootDocs.filter((d) => d.isReadOnly && !d.isArticle);
    const myArticleDocs = rootDocs.filter((d) => !d.isReadOnly && d.isArticle);

    const hasRaDocs = myRaDocs.length > 0 || sharedRaDocs.length > 0;
    const hasArticleDocs = myArticleDocs.length > 0;

    return (
        <nav className={styles.navContainer} aria-label="Reference Architecture documents">
            {onAddNew && (
                <button
                    type="button"
                    className={styles.newRefArchButton}
                    onClick={() => onAddNew(null)}
                    title="Create new Document"
                >

                    <span>New Document</span>
                    <Plus size={18} aria-hidden="true" focusable="false" />

                </button>
            )}
            {onAddNew && (hasRaDocs || hasArticleDocs) && (
                <div className={styles.sectionDivider} />
            )}
            <div className={styles.documentsList}>
                {!hasRaDocs && !hasArticleDocs && (
                    <div className={styles.emptyState}>No documents yet. Create your first!</div>
                )}

                {hasRaDocs && (
                    <div className={styles.sectionGroup}>
                        <button
                            className={styles.sectionToggle}
                            onClick={toggleRa}
                        >
                            <span>My Reference Architectures</span>
                            <ChevronDown
                                size={14}
                                className={`${styles.chevronIcon} ${raExpanded ? styles.chevronExpanded : ''}`}
                            />
                        </button>
                        {raExpanded && (
                            <div className={styles.sectionContent}>
                                {myRaDocs.map((doc) => renderDocumentTree(doc))}
                                {sharedRaDocs.length > 0 && (
                                    <>
                                        <div className={styles.sharedWithMeHeader}>
                                            <Eye size={12} />
                                            <span>Shared with Me</span>
                                        </div>
                                        <div className={styles.sharedSection}>
                                            {sharedRaDocs.map((doc) => renderDocumentTree(doc))}
                                        </div>
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {hasRaDocs && hasArticleDocs && (
                    <div className={styles.sectionDivider} />
                 
                )}

                {hasArticleDocs && (
                    <div className={styles.sectionGroup}>
                        <button
                            className={styles.sectionToggle}
                            onClick={toggleArticle}
                        >
                            <span>My Articles</span>
                            <ChevronDown
                                size={14}
                                className={`${styles.chevronIcon} ${articleExpanded ? styles.chevronExpanded : ''}`}
                            />
                        </button>
                        {articleExpanded && (
                            <div className={styles.sectionContent}>
                                {myArticleDocs.map((doc) => renderDocumentTree(doc))}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </nav>
    );
};

export default PageTabs;
