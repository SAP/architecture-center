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
