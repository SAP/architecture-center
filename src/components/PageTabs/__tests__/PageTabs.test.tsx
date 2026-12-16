/// <reference types="@testing-library/jest-dom" />
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PageTabs from '../index';

const mockOpenDocument = jest.fn();
const mockUsePageDataStore = jest.fn();

jest.mock('@site/src/store/pageDataStore', () => ({
    usePageDataStore: () => mockUsePageDataStore(),
}));

jest.mock('@ui5/webcomponents-icons/dist/AllIcons', () => ({}));

jest.mock('lucide-react', () => ({
    Plus: (props: React.SVGProps<SVGSVGElement>) => <svg {...props} />,
    Eye: (props: React.SVGProps<SVGSVGElement>) => <svg {...props} />,
    ChevronDown: (props: React.SVGProps<SVGSVGElement>) => <svg {...props} />,
}));


const documents = [
    {
        id: 'root',
        title: 'Main Architecture',
        tags: [],
        authors: [],
        editorState: null,
        parentId: null,
        isArticle: false,
    },
    {
        id: 'child',
        title: 'Integration Details',
        tags: [],
        authors: [],
        editorState: null,
        parentId: 'root',
        isArticle: false,
    },
    {
        id: 'shared',
        title: 'Shared Architecture',
        tags: [],
        authors: [],
        editorState: null,
        parentId: null,
        isReadOnly: true,
        isArticle: false,
    },
    {
        id: 'article',
        title: 'News Article',
        tags: [],
        authors: [],
        editorState: null,
        parentId: null,
        isArticle: true,
    },
];

describe('PageTabs', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockUsePageDataStore.mockReturnValue({
            documents,
            activeDocumentId: 'root',
            openDocument: mockOpenDocument,
        });
    });

    it('exposes document navigation as named buttons and marks the active document', () => {
        render(<PageTabs onAddNew={jest.fn()} />);

        expect(
            screen.getByRole('navigation', { name: 'Reference Architecture documents' })
        ).toBeInTheDocument();

        const activeDocument = screen.getByRole('button', { name: 'Open Main Architecture' });
        expect(activeDocument).toHaveAttribute('aria-current', 'page');
        expect(screen.getByRole('button', { name: 'Open Integration Details' })).not.toHaveAttribute(
            'aria-current'
        );
        expect(
            screen.getByRole('button', { name: 'Open Shared Architecture (view only)' })
        ).toBeInTheDocument();
    });

    it('opens a document from the keyboard', async () => {
        const user = userEvent.setup();
        render(<PageTabs onAddNew={jest.fn()} />);

        const childDocument = screen.getByRole('button', { name: 'Open Integration Details' });
        childDocument.focus();
        await user.keyboard('{Enter}');

        expect(mockOpenDocument).toHaveBeenCalledWith('child');
    });

    it('keeps the add action separate from document activation', async () => {
        const user = userEvent.setup();
        const onAddNew = jest.fn();
        render(<PageTabs onAddNew={onAddNew} />);

        const documentButton = screen.getByRole('button', { name: 'Open Main Architecture' });
        const addButton = screen.getByRole('button', { name: 'Add sub-page to Main Architecture' });

        expect(documentButton).not.toContainElement(addButton);
        await user.click(addButton);

        expect(onAddNew).toHaveBeenCalledWith('root');
        expect(mockOpenDocument).not.toHaveBeenCalled();
        expect(
            screen.queryByRole('button', { name: 'Add sub-page to Shared Architecture' })
        ).not.toBeInTheDocument();
    });

    it.each([
        { id: 'root', section: 'My Reference Architectures', documentName: 'Open Main Architecture' },
        { id: 'article', section: 'My Articles', documentName: 'Open News Article' },
    ])('keeps $section collapsed when the active document is edited', async ({ id, section, documentName }) => {
        const user = userEvent.setup();
        const onAddNew = jest.fn();
        mockUsePageDataStore.mockReturnValue({ documents, activeDocumentId: id, openDocument: mockOpenDocument });
        const { rerender } = render(<PageTabs onAddNew={onAddNew} />);

        expect(screen.getByRole('button', { name: documentName })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: section }));
        expect(screen.queryByRole('button', { name: documentName })).not.toBeInTheDocument();

        const editedDocuments = documents.map((document) => (
            document.id === id ? { ...document, editorState: 'Updated editor content' } : document
        ));
        mockUsePageDataStore.mockReturnValue({
            documents: editedDocuments,
            activeDocumentId: id,
            openDocument: mockOpenDocument,
        });
        rerender(<PageTabs onAddNew={onAddNew} />);

        expect(screen.queryByRole('button', { name: documentName })).not.toBeInTheDocument();
    });

    it('expands the section when a different document becomes active', async () => {
        const user = userEvent.setup();
        const { rerender } = render(<PageTabs />);

        await user.click(screen.getByRole('button', { name: 'My Reference Architectures' }));
        expect(screen.queryByRole('button', { name: 'Open Integration Details' })).not.toBeInTheDocument();

        mockUsePageDataStore.mockReturnValue({
            documents,
            activeDocumentId: 'child',
            openDocument: mockOpenDocument,
        });
        rerender(<PageTabs />);

        expect(screen.getByRole('button', { name: 'Open Integration Details' })).toHaveAttribute('aria-current', 'page');
    });
});
