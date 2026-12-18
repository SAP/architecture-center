// Set Docusaurus theme immediately to prevent FOUC in Safari
const setDocusaurusTheme = `(function() {
    // Match Docusaurus's light default before React and UI5 mount.
    var theme = 'light';
    try {
        var stored = window['localStorage'].getItem('theme');
        if (stored === 'light' || stored === 'dark') {
            theme = stored;
        }
    } catch(e) {}
    document.documentElement.setAttribute('data-theme', theme);
})();`;

const callInitTheme = `(function() {
    const configScript = document.createElement('script');
    configScript.type = 'application/json';
    configScript.setAttribute('data-ui5-config', '');

    // Keep UI5's first paint in sync with the Docusaurus preference.
    let theme = 'sap_horizon';
    try {
        if (window['localStorage'].getItem('theme') === 'dark') theme = 'sap_horizon_dark';
    } catch {}

    configScript.textContent = JSON.stringify({ theme: theme });
    document.head.appendChild(configScript);
})();`;

// Initialize both themes inline to prevent a mismatched first paint.
export default () => {
    return {
        name: 'init-ui5-theme',
        injectHtmlTags() {
            return {
                headTags: [
                    {
                        tagName: 'script',
                        innerHTML: setDocusaurusTheme,
                    },
                    {
                        tagName: 'script',
                        innerHTML: callInitTheme,
                    },
                ],
            };
        },
    };
};
