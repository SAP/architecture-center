/// <reference types="@testing-library/jest-dom" />
import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ViewpointTiles from '..';

let mockWindowSize: 'mobile' | 'desktop' = 'mobile';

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

jest.mock('@docusaurus/theme-common', () => ({
    useWindowSize: () => mockWindowSize,
    ThemedComponent: ({ children }: {
        children: (props: { theme: 'light' | 'dark'; className: string }) => React.ReactNode;
    }) => children({ theme: 'light', className: 'theme-light' }),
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
    return (
        <MockSidebarProvider value={{ shown, toggle: () => setShown((previous) => !previous) }}>
            <ViewpointTiles />
            {shown && <nav aria-label="Reference architectures navigation">Filtered architectures</nav>}
        </MockSidebarProvider>
    );
}

beforeEach(() => {
    mockWindowSize = 'mobile';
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
