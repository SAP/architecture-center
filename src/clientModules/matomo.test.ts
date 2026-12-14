import type { ClientModule } from '@docusaurus/types';
import type { MatomoCommand } from '../analytics/matomoTracker';

jest.mock('@generated/docusaurus.config', () => ({
    __esModule: true,
    default: {
        baseUrl: '/',
        title: 'SAP Architecture Center',
        titleDelimiter: '|',
    },
}));

type Route = Parameters<NonNullable<ClientModule['onRouteDidUpdate']>>[0]['location'];
let clientModule: ClientModule;
let previousLocation: Route | null;

function navigate(path: string, title: string): void {
    window.history.replaceState({}, '', path);
    document.title = title;
    const { pathname, search, hash } = window.location;
    const location = { pathname, search, hash, state: null, key: path };
    clientModule.onRouteDidUpdate!({ location, previousLocation });
    previousLocation = location;
}

function commands(): MatomoCommand[] {
    return (window._paq ?? []) as MatomoCommand[];
}

beforeEach(() => {
    jest.resetModules();
    jest.useFakeTimers();
    delete window._paq;
    document.head.innerHTML = '';
    previousLocation = null;
    clientModule = require('./matomo').default;
});

afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    delete window._paq;
});

test('waits for the updated title on initial rendering and soft navigation', () => {
    navigate('/docs/ref-arch/a', 'Old title');
    expect(commands()).toHaveLength(0);
    document.title = 'Architecture A | SAP Architecture Center';
    jest.runOnlyPendingTimers();
    navigate('/news/example', 'Architecture A');
    document.title = 'News | SAP Architecture Center';
    jest.runOnlyPendingTimers();

    expect(commands().filter(([method]) => method === 'setDocumentTitle')).toEqual([
        ['setDocumentTitle', 'Architecture A'],
        ['setDocumentTitle', 'News'],
    ]);
    expect(commands().filter(([method]) => method === 'trackPageView')).toHaveLength(2);
    expect(document.querySelectorAll('script')).toHaveLength(1);
    expect(document.title).toBe('News | SAP Architecture Center');
});

test('rapid navigation cancels the superseded page view', () => {
    navigate('/docs/ref-arch/a', 'A');
    navigate('/docs/ref-arch/b', 'B');
    jest.runOnlyPendingTimers();

    expect(commands().filter(([method]) => method === 'setCustomUrl')).toEqual([
        ['setCustomUrl', 'http://localhost/docs/ref-arch/b'],
    ]);
    expect(commands().filter(([method]) => method === 'trackPageView')).toHaveLength(1);
});

test('a stale route callback cannot track a newer URL with an obsolete title', () => {
    navigate('/docs/ref-arch/a', 'A');
    window.history.replaceState({}, '', '/docs/ref-arch/b');
    jest.runOnlyPendingTimers();

    expect(commands()).toHaveLength(0);
    expect(document.querySelectorAll('script')).toHaveLength(0);
});

test('a heading change before the first callback still records the initial page once', () => {
    navigate('/docs/ref-arch/a', 'A');
    navigate('/docs/ref-arch/a#diagram', 'A');
    jest.runOnlyPendingTimers();
    navigate('/docs/ref-arch/a?_highlight=SAP#overview', 'A');
    jest.runOnlyPendingTimers();

    expect(commands().filter(([method]) => method === 'trackPageView')).toHaveLength(1);
});

test('search typing is untracked and does not change the previous-page referrer', () => {
    navigate('/', 'Home');
    jest.runOnlyPendingTimers();
    navigate('/search?q=s', 'Search s');
    jest.runOnlyPendingTimers();
    navigate('/search?q=sap', 'Search sap');
    jest.runOnlyPendingTimers();
    navigate('/docs/ref-arch/a?_highlight=SAP', 'A');
    jest.runOnlyPendingTimers();

    expect(commands().filter(([method]) => method === 'trackPageView')).toHaveLength(2);
    expect(commands().filter(([method]) => method === 'setReferrerUrl')).toEqual([
        ['setReferrerUrl', 'http://localhost/'],
    ]);
});

test('entering search cancels a pending content-page callback', () => {
    navigate('/docs/ref-arch/a', 'A');
    navigate('/search?q=sap', 'Search');
    jest.runOnlyPendingTimers();

    expect(commands()).toHaveLength(0);
});

test('recognizes the search route when the site has a non-root base URL', () => {
    require('@generated/docusaurus.config').default.baseUrl = '/architecture/';
    navigate('/architecture/search/?q=sap', 'Search');
    jest.runOnlyPendingTimers();
    expect(commands()).toHaveLength(0);

    navigate('/architecture/docs/ref-arch/a', 'A');
    jest.runOnlyPendingTimers();
    expect(commands().filter(([method]) => method === 'trackPageView')).toHaveLength(1);
});

