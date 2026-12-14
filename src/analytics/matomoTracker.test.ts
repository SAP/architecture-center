import type { MatomoCommand, MatomoConfig } from './matomoTracker';

const config: MatomoConfig = { url: 'http://localhost:8000/', siteId: '1' };
let tracker: typeof import('./matomoTracker');

function navigate(path: string, title: string): void {
    window.history.replaceState({}, '', path);
    document.title = title;
}

function commands(): MatomoCommand[] {
    return window._paq as MatomoCommand[];
}

beforeEach(() => {
    jest.resetModules();
    delete window._paq;
    document.head.innerHTML = '';
    navigate('/', 'SAP Architecture Center');
    tracker = require('./matomoTracker');
});

afterEach(() => {
    delete window._paq;
});

test('initializes once and queues a page view with the actual browser title and URL', () => {
    navigate('/docs/ref-arch/001234?utm_source=newsletter#overview', 'Architecture A | SAP Architecture Center');
    const title = tracker.getTrackingTitle(document.title, 'SAP Architecture Center', '|');
    tracker.trackPageView(config, title);
    tracker.trackPageView(config);

    expect(commands()).toEqual([
        ['setTrackerUrl', 'http://localhost:8000/matomo.php'],
        ['setSiteId', '1'],
        ['setCustomUrl', 'http://localhost/docs/ref-arch/001234?utm_source=newsletter'],
        ['setDocumentTitle', 'Architecture A'],
        ['trackPageView'],
    ]);
    const scripts = document.querySelectorAll<HTMLScriptElement>('script[src="http://localhost:8000/matomo.js"]');
    expect(scripts).toHaveLength(1);
    expect(scripts[0].async).toBe(true);
    expect(document.title).toBe('Architecture A | SAP Architecture Center');
});

test.each([
    ['Architecture A | SAP Architecture Center', '|', 'Architecture A'],
    ['SAP Architecture Center', '|', 'SAP Architecture Center'],
    ['Architecture A', '|', 'Architecture A'],
    ['SAP Architecture Center news | SAP Architecture Center', '|', 'SAP Architecture Center news'],
    ['A | SAP Architecture Center | B | SAP Architecture Center', '|', 'A | SAP Architecture Center | B'],
    ['Architecture A | Another site', '|', 'Architecture A | Another site'],
    ['Architecture A — SAP Architecture Center', '—', 'Architecture A'],
    ['Architecture A | SAP Architecture Center', '—', 'Architecture A | SAP Architecture Center'],
])('strips only the configured final branding suffix: %s', (title, delimiter, expected) => {
    expect(tracker.getTrackingTitle(title, 'SAP Architecture Center', delimiter)).toBe(expected);
});

test('soft navigation records the new page and uses the last tracked URL as referrer', () => {
    navigate('/docs/ref-arch/a', 'A');
    tracker.trackPageView(config);
    navigate('/news/example', 'News');
    tracker.trackPageView(config);

    expect(commands().slice(5)).toEqual([
        ['setReferrerUrl', 'http://localhost/docs/ref-arch/a'],
        ['setCustomUrl', 'http://localhost/news/example'],
        ['setDocumentTitle', 'News'],
        ['trackPageView'],
    ]);
    expect(document.querySelectorAll('script')).toHaveLength(1);
});

test('heading, highlighting, and query-order changes do not duplicate views', () => {
    navigate('/docs/ref-arch/a?b=2&a=1', 'A');
    tracker.trackPageView(config);
    navigate('/docs/ref-arch/a?a=1&b=2&_highlight=SAP#diagram', 'A');
    tracker.trackPageView(config);
    navigate('/docs/ref-arch/a?b=2&_highlight=AI&a=1#overview', 'A');
    tracker.trackPageView(config);

    expect(commands().filter(([method]) => method === 'trackPageView')).toHaveLength(1);
    expect(tracker.getTrackingUrl(window.location)).toBe('http://localhost/docs/ref-arch/a?a=1&b=2');
});

test('meaningful query changes and returning to an earlier page record new views', () => {
    navigate('/docs/ref-arch/a?utm_source=one', 'A');
    tracker.trackPageView(config);
    navigate('/docs/ref-arch/a?utm_source=two', 'A');
    tracker.trackPageView(config);
    navigate('/docs/ref-arch/a?utm_source=one', 'A');
    tracker.trackPageView(config);

    expect(commands().filter(([method]) => method === 'trackPageView')).toHaveLength(3);
});

test('uses the live command processor after Matomo replaces the initial queue', () => {
    tracker.trackPageView(config);
    const initialQueue = commands();
    const push = jest.fn();
    window._paq = { push };
    navigate('/docs/ref-arch/a', 'A');
    tracker.trackPageView(config);

    expect(push.mock.calls).toEqual([
        [['setReferrerUrl', 'http://localhost/']],
        [['setCustomUrl', 'http://localhost/docs/ref-arch/a']],
        [['setDocumentTitle', 'A']],
        [['trackPageView']],
    ]);
    expect(initialQueue).toHaveLength(5);
});

test('normalizes a Matomo base URL without a trailing slash', () => {
    tracker.trackPageView({ ...config, url: 'http://localhost:8000/matomo' });

    expect(commands()[0]).toEqual(['setTrackerUrl', 'http://localhost:8000/matomo/matomo.php']);
    expect(document.querySelector('script')?.src).toBe('http://localhost:8000/matomo/matomo.js');
});

test('disabled tracking creates neither a queue nor a script', () => {
    tracker.trackPageView(null);
    tracker.trackPageView(undefined);

    expect(window._paq).toBeUndefined();
    expect(document.querySelectorAll('script')).toHaveLength(0);
});

test('disabled tracking leaves an existing queue untouched', () => {
    const push = jest.fn();
    window._paq = { push };
    tracker.trackPageView(null);

    expect(push).not.toHaveBeenCalled();
    expect(document.querySelectorAll('script')).toHaveLength(0);
});

test('a drawio download click sends one native action with only the public diagram identity', () => {
    tracker.trackPageView(config);
    tracker.trackDrawioDownloadClick('001234/architecture.drawio');

    expect(commands().slice(5)).toEqual([
        ['trackLink', 'http://localhost/001234/architecture.drawio', 'download'],
    ]);
    expect(commands().some(([method]) => method === 'trackEvent' || method === 'enableLinkTracking')).toBe(false);
});

test('each activation records exactly one download, including repeated clicks on the same diagram', () => {
    tracker.trackPageView(config);
    tracker.trackDrawioDownloadClick('137800/architecture.drawio');
    tracker.trackDrawioDownloadClick('137800/architecture.drawio');

    expect(commands().filter(([method]) => method === 'trackLink')).toEqual([
        ['trackLink', 'http://localhost/137800/architecture.drawio', 'download'],
        ['trackLink', 'http://localhost/137800/architecture.drawio', 'download'],
    ]);
});

test('diagram identities distinguish documents and multiple source diagrams without build hashes', () => {
    tracker.trackPageView(config);
    const ids = ['001234/architecture.drawio', '137800/architecture.drawio', '137800/detail.drawio'];
    for (const id of ids) {
        tracker.trackDrawioDownloadClick(id);
    }

    expect(commands().filter(([method]) => method === 'trackLink').map((command) => command[1])).toEqual(
        ids.map((id) => `http://localhost/${id}`)
    );
});

test('native download reporting URLs exclude page query parameters and encode public filenames', () => {
    navigate('/docs/ref-arch/137800?utm_source=newsletter#diagram', 'Architecture');
    tracker.trackPageView(config);
    tracker.trackDrawioDownloadClick('137800/architecture overview.drawio');

    expect(commands().filter(([method]) => method === 'trackLink')).toEqual([
        ['trackLink', 'http://localhost/137800/architecture%20overview.drawio', 'download'],
    ]);
});

test.each([
    undefined,
    '',
    'user-edited.drawio',
    'blob:http://localhost/private.drawio',
    'https://example.com/private.drawio',
    '137800/architecture.drawio?token=secret',
    '137800/architecture#contents.drawio',
    '137800/local\\architecture.drawio',
    '137800/local\narchitecture.drawio',
    '137800/\ud800.drawio',
    './architecture.drawio',
    '../architecture.drawio',
    '137800/../architecture.drawio',
])('does not track absent or unsafe diagram metadata: %s', (id) => {
    tracker.trackPageView(config);
    tracker.trackDrawioDownloadClick(id);

    expect(commands().filter(([method]) => method === 'trackLink')).toHaveLength(0);
});

test('download clicks do nothing when tracking has not been initialized', () => {
    tracker.trackPageView(null);
    tracker.trackDrawioDownloadClick('137800/architecture.drawio');

    expect(window._paq).toBeUndefined();
    expect(document.querySelectorAll('script')).toHaveLength(0);
});

test('download clicks use the live processor without requiring the Matomo script to be available', () => {
    tracker.trackPageView(config);
    const push = jest.fn();
    window._paq = { push };
    tracker.trackDrawioDownloadClick('137800/architecture.drawio');

    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith([
        'trackLink', 'http://localhost/137800/architecture.drawio', 'download',
    ]);
});

test('Matomo failures cannot throw from a download activation', () => {
    tracker.trackPageView(config);
    window._paq = { push: () => { throw new Error('Matomo unavailable'); } };

    expect(() => tracker.trackDrawioDownloadClick('137800/architecture.drawio')).not.toThrow();
    delete window._paq;
    expect(() => tracker.trackDrawioDownloadClick('137800/architecture.drawio')).not.toThrow();
});
