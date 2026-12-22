/// <reference types="@testing-library/jest-dom" />
import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ViewpointTiles from '..';

let mockWindowSize: 'mobile' | 'desktop' = 'mobile';
let mockTheme: 'light' | 'dark' = 'light';

jest.mock('@docusaurus/Link', () => ({
    __esModule: true,
    default: ({ to, onClick, children, ...props }: React.ComponentProps<'a'> & { to: string }) => (
        <a
            {...props}
            href={to}
            onClick={(event) => {
                onClick?.(event);
                if (
                    !event.defaultPrevented && event.button === 0 &&
                    !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
                ) {
                    window.history.pushState({}, '', to);
                }
                // Emulate router navigation above without JSDOM trying to load a page.
                event.preventDefault();
            }}
        >
            {children}
        </a>
    ),
}));

jest.mock('@docusaurus/useBaseUrl', () => ({
    __esModule: true,
    default: (path: string) => `/preview${path}`,
    useBaseUrlUtils: () => ({ withBaseUrl: (path: string) => `/preview${path}` }),
}));

jest.mock('@docusaurus/router', () => ({
    useLocation: () => ({ pathname: window.location.pathname, search: window.location.search }),
}), { virtual: true });

jest.mock('@docusaurus/theme-common', () => ({
    useWindowSize: () => mockWindowSize,
    ThemedComponent: ({ children }: {
        children: (props: { theme: 'light' | 'dark'; className: string }) => React.ReactNode;
    }) => children({ theme: mockTheme, className: `theme-${mockTheme}` }),
}));

jest.mock('@docusaurus/theme-common/internal', () => {
    const react = jest.requireActual<typeof import('react')>('react');
    const context = react.createContext({ shown: false, toggle: () => {} });
    return {
        useNavbarMobileSidebar: () => react.useContext(context),
        MockSidebarProvider: context.Provider,
    };
}, { virtual: true });

const { MockSidebarProvider } = jest.requireMock('@docusaurus/theme-common/internal') as {
    MockSidebarProvider: React.Provider<{ shown: boolean; toggle: () => void }>;
};

function NavigationHarness({ initiallyShown = false }: { initiallyShown?: boolean }) {
    const [shown, setShown] = useState(initiallyShown);
    const [menuVersion, setMenuVersion] = useState(0);
    return (
        <MockSidebarProvider value={{ shown, toggle: () => setShown((previous) => !previous) }}>
            <ViewpointTiles />
            {shown && (
                <nav key={menuVersion} aria-label="Reference architectures navigation" data-viewpoint-results tabIndex={-1}>
                    <a href="/preview/docs/ref-arch/a22904">Matching architecture</a>
                    <button onClick={() => setShown(false)}>Close results</button>
                    <button onClick={() => setMenuVersion((version) => version + 1)}>Refresh results</button>
                </nav>
            )}
        </MockSidebarProvider>
    );
}

beforeEach(() => {
    mockWindowSize = 'mobile';
    mockTheme = 'light';
    window.history.replaceState({}, '', '/preview/docs/ref-arch');
});

describe('ViewpointTiles navigation', () => {
    it.each([
        { name: /AI & Machine Learning/, query: '?expanded=ai' },
        { name: /Amazon Web Services/, query: '?partners=aws' },
        { name: /Community Content/, query: '?communityContent=true' },
        { name: /Archived Documents/, query: '?archive=true' },
    ])('opens mobile navigation when selecting $query and preserves the filter URL', async ({ name, query }) => {
        const user = userEvent.setup();
        render(<NavigationHarness />);
        const tile = screen.getByRole('link', { name });
        const destination = `/preview/docs/ref-arch${query}`;

        expect(tile).toHaveAttribute('href', destination);
        expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
        await user.click(tile);

        expect(screen.getByRole('navigation', { name: 'Reference architectures navigation' })).toBeVisible();
        expect(window.location.pathname + window.location.search).toBe(destination);
    });

    it('supports keyboard Enter activation on mobile', async () => {
        const user = userEvent.setup();
        render(<NavigationHarness />);
        screen.getByRole('link', { name: /AI & Machine Learning/ }).focus();

        await user.keyboard('{Enter}');

        expect(screen.getByRole('navigation')).toBeVisible();
        expect(window.location.search).toBe('?expanded=ai');
        await waitFor(() => expect(screen.getByRole('navigation')).toHaveFocus());

        await user.tab();
        expect(screen.getByRole('link', { name: 'Matching architecture' })).toHaveFocus();
    });

    it('returns focus to the originating tile when the results drawer closes', async () => {
        const user = userEvent.setup();
        render(<NavigationHarness />);
        const tile = screen.getByRole('link', { name: /Amazon Web Services/ });

        await user.click(tile);
        await waitFor(() => expect(screen.getByRole('navigation')).toHaveFocus());
        await user.click(screen.getByRole('button', { name: 'Close results' }));

        expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
        expect(tile).toHaveFocus();
    });

    it('keeps focus in results when navigation replaces the menu', async () => {
        const user = userEvent.setup();
        render(<NavigationHarness />);

        await user.click(screen.getByRole('link', { name: /AI & Machine Learning/ }));
        await waitFor(() => expect(screen.getByRole('navigation')).toHaveFocus());
        const previousMenu = screen.getByRole('navigation');
        await user.click(screen.getByRole('button', { name: 'Refresh results' }));

        expect(previousMenu).not.toBeInTheDocument();
        await waitFor(() => expect(screen.getByRole('navigation')).toHaveFocus());
    });

    it('keeps the mobile drawer closed when selecting a tile on desktop', async () => {
        mockWindowSize = 'desktop';
        const user = userEvent.setup();
        render(<NavigationHarness />);

        await user.click(screen.getByRole('link', { name: /AI & Machine Learning/ }));

        expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
        expect(window.location.search).toBe('?expanded=ai');
    });

    it.each(['ctrlKey', 'metaKey', 'shiftKey', 'altKey'])('keeps the mobile drawer closed for %s clicks', (modifier) => {
        render(<NavigationHarness />);

        fireEvent.click(screen.getByRole('link', { name: /AI & Machine Learning/ }), { [modifier]: true });

        expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
        expect(window.location.search).toBe('');
    });

    it('keeps an already open drawer open when another viewpoint is selected', async () => {
        const user = userEvent.setup();
        render(<NavigationHarness initiallyShown />);

        await user.click(screen.getByRole('link', { name: /Archived Documents/ }));

        expect(screen.getByRole('navigation')).toBeVisible();
        expect(window.location.search).toBe('?archive=true');
    });
});

function logoSrc(linkName: RegExp): string | null | undefined {
    return screen.getByRole('link', { name: linkName }).querySelector('img')?.getAttribute('src');
}

describe('ViewpointTiles partner logos', () => {
    it('renders the light logo in light mode', () => {
        render(<NavigationHarness />);
        expect(logoSrc(/Amazon Web Services/)).toBe('/preview/img/landingPage/AC_amazon_logo_light.webp');
    });

    it('renders the dark logo in dark mode when a dark variant exists', () => {
        mockTheme = 'dark';
        render(<NavigationHarness />);
        expect(logoSrc(/Amazon Web Services/)).toBe('/preview/img/landingPage/AC_amazon_logo_dark.webp');
    });

    it('falls back to the light logo in dark mode for single-variant partners', () => {
        mockTheme = 'dark';
        render(<NavigationHarness />);
        // Google Cloud Platform ships only a light logo, so dark must fall back to it.
        expect(logoSrc(/Google Cloud Platform/)).toBe('/preview/img/landingPage/AC_google_logo.webp');
    });

    it('marks the logo decorative (empty alt) so the title is not announced twice', () => {
        render(<NavigationHarness />);
        const img = screen.getByRole('link', { name: /Amazon Web Services/ }).querySelector('img');
        expect(img).toHaveAttribute('alt', '');
    });
});
