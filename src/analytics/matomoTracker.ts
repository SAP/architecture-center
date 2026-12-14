export interface MatomoConfig {
    url: string;
    siteId: string;
}

export type MatomoCommand = [string, ...unknown[]];
type MatomoQueue = { push: (...commands: MatomoCommand[]) => unknown };

declare global {
    interface Window {
        // matomo.js replaces the initial array with its live command processor.
        _paq?: MatomoQueue;
    }
}

let initialized = false;
let lastTrackedUrl: string | undefined;

export function getTrackingUrl(location: { pathname: string; search: string }): string {
    const url = new URL(location.pathname + location.search, window.location.origin);
    // Heading fragments and search highlighting do not identify a new page.
    // Retain other query parameters, including campaign attribution.
    url.searchParams.delete('_highlight');
    url.searchParams.sort();
    return url.href;
}

export function getTrackingTitle(title: string, siteTitle: string, titleDelimiter: string): string {
    const siteSuffix = ` ${titleDelimiter} ${siteTitle}`;
    return title.endsWith(siteSuffix) ? title.slice(0, -siteSuffix.length) : title;
}

export function trackPageView(config: MatomoConfig | null | undefined, title?: string): void {
    if (!config || typeof window === 'undefined') return;

    // Read the live queue on each action, including after matomo.js has loaded.
    const tracker = (window._paq = window._paq || ([] as MatomoCommand[]));
    if (!initialized) {
        const baseUrl = config.url.replace(/\/+$/, '') + '/';
        tracker.push(['setTrackerUrl', `${baseUrl}matomo.php`]);
        tracker.push(['setSiteId', config.siteId]);

        const script = document.createElement('script');
        script.async = true;
        script.src = `${baseUrl}matomo.js`;
        document.head.appendChild(script);
        initialized = true;
    }

    const url = getTrackingUrl(window.location);
    if (url === lastTrackedUrl) return;

    // Keep the external browser referrer on entry; then use the previous page.
    if (lastTrackedUrl) tracker.push(['setReferrerUrl', lastTrackedUrl]);
    tracker.push(['setCustomUrl', url]);
    tracker.push(['setDocumentTitle', title ?? document.title]);
    tracker.push(['trackPageView']);
    lastTrackedUrl = url;
}

export function trackDrawioDownloadClick(publicDiagramId: string | undefined): void {
    if (!initialized || typeof window === 'undefined') return;

    // The remark plugin supplies this ID from published front matter and the
    // original relative path. Never fall back to URLs or user-provided filenames.
    if (!publicDiagramId || !/^[A-Za-z0-9._-]{1,64}\/[^?#\\\x00-\x1f\x7f]+\.drawio$/i.test(publicDiagramId)) return;
    const segments = publicDiagramId.split('/');
    if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return;

    // Matomo's Downloads report uses URLs. This reporting-only URL represents
    // the stable public ID; the browser still follows the original asset href.
    try {
        const downloadUrl = new URL(`/${segments.map(encodeURIComponent).join('/')}`, window.location.origin).href;
        // Explicit classification supports .drawio without automatic extension
        // detection. Do not also send an event or enable global link tracking.
        window._paq?.push(['trackLink', downloadUrl, 'download']);
    } catch {
        // Analytics failures must never interfere with the native download link.
    }
}
