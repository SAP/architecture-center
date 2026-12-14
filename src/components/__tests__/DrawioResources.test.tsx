/// <reference types="@testing-library/jest-dom" />
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { trackDrawioDownloadClick } from '../../analytics/matomoTracker';

jest.mock('../../analytics/matomoTracker', () => ({ trackDrawioDownloadClick: jest.fn() }));
jest.mock('@ui5/webcomponents-icons/dist/copy.js', () => ({}));
jest.mock('@ui5/webcomponents-icons/dist/accept.js', () => ({}));
jest.mock('@ui5/webcomponents-react', () => ({
    FlexBox: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Button: ({ children, onClick }: { children: React.ReactNode; onClick?: (event: CustomEvent) => void }) => (
        <button onClick={(event) => {
            // Like UI5: stop the native click, then invoke the public click callback
            // with a CustomEvent. A handler on the surrounding anchor must not work.
            event.stopPropagation();
            onClick?.(new CustomEvent('click'));
        }}>
            {children}
        </button>
    ),
}));
jest.mock('@theme/Admonition', () => ({
    __esModule: true,
    default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('@mui/material/IconButton', () => ({ __esModule: true, default: () => null }));
jest.mock('@mui/icons-material/ContentCopy', () => ({ __esModule: true, default: () => null }));
jest.mock('@mui/icons-material/Check', () => ({ __esModule: true, default: () => null }));
jest.mock('../LinkDrawioViewer', () => ({
    __esModule: true,
    default: () => <a href="https://app.diagrams.net">Edit</a>,
}));

const DrawioResources = require('../DrawioResources').default;
const diagramId = '137800/architecture.drawio';
const fileUrl = '/architecture-137800-buildhash.drawio';

function renderDownload() {
    render(<DrawioResources drawioFile={fileUrl} drawioXml="<mxfile/>" drawioDownloadId={diagramId} />);
    const button = screen.getByRole('button', { name: 'Download' });
    const link = button.closest('a')!;
    // Prevent actual navigation in JSDOM only; the production handler never does this.
    link.addEventListener('click', (event) => event.preventDefault(), true);
    return { button, link };
}

beforeEach(() => {
    jest.clearAllMocks();
});

test('the UI5 Button onClick records one download even when the native event cannot reach the anchor', () => {
    const { button } = renderDownload();
    fireEvent.click(button);

    expect(trackDrawioDownloadClick).toHaveBeenCalledTimes(1);
    expect(trackDrawioDownloadClick).toHaveBeenCalledWith(diagramId);
});

test.each(['{Enter}', ' '])('keyboard activation uses the Button click callback: %s', async (key) => {
    const user = userEvent.setup();
    const { button } = renderDownload();
    button.focus();
    await user.keyboard(key);

    expect(trackDrawioDownloadClick).toHaveBeenCalledTimes(1);
    expect(trackDrawioDownloadClick).toHaveBeenCalledWith(diagramId);
});

test('middle-click records once while right-click and other auxiliary clicks are ignored', () => {
    const { link } = renderDownload();
    fireEvent(link, new MouseEvent('auxclick', { button: 1, bubbles: true }));
    fireEvent(link, new MouseEvent('auxclick', { button: 2, bubbles: true }));
    fireEvent(link, new MouseEvent('auxclick', { button: 0, bubbles: true }));

    expect(trackDrawioDownloadClick).toHaveBeenCalledTimes(1);
    expect(trackDrawioDownloadClick).toHaveBeenCalledWith(diagramId);
});

test('the actual file URL and native download attribute are retained', () => {
    const { link } = renderDownload();

    expect(link).toHaveAttribute('href', fileUrl);
    expect(link).toHaveAttribute('download');
    expect(link).toHaveAttribute('data-matomo-drawio-download-id', diagramId);
});

test('the editor link does not produce a download action', () => {
    renderDownload();
    const edit = screen.getByRole('link', { name: 'Edit' });
    edit.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(edit);

    expect(trackDrawioDownloadClick).not.toHaveBeenCalled();
});
