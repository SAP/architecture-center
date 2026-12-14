import type { ClientModule } from '@docusaurus/types';
import siteConfig from '@generated/docusaurus.config';
import { getTrackingTitle, getTrackingUrl, trackPageView, type MatomoConfig } from '../analytics/matomoTracker';

// Public tracker configuration, not credentials. Set to null to disable tracking.
// This endpoint is local-only; review it and the host guard before deployment.
const matomoConfig: MatomoConfig | null = {
    url: 'http://localhost:8000/',
    siteId: '1',
};
let pageTimer: number | undefined;

const clientModule: ClientModule = {
    onRouteDidUpdate({ location }) {
        if (!matomoConfig || typeof window === 'undefined') return;
        if (!['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) return;
        window.clearTimeout(pageTimer);

        // Search queries change on every keystroke. Leave search instrumentation
        // out until we introduce deliberate site-search tracking.
        const sitePath = location.pathname.slice(siteConfig.baseUrl.length).replace(/\/$/, '');
        if (sitePath === 'search') return;

        const url = getTrackingUrl(location);
        // Docusaurus's head manager updates document.title asynchronously.
        pageTimer = window.setTimeout(() => {
            // A redirect or newer navigation must not pair an old URL with a new title.
            if (url !== getTrackingUrl(window.location)) return;
            const title = getTrackingTitle(document.title, siteConfig.title, siteConfig.titleDelimiter);
            trackPageView(matomoConfig, title);
        }, 0);
    },
};

export default clientModule;
