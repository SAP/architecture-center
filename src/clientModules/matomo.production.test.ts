/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://architecture.learning.sap.com/"}
 */
import clientModule from './matomo';

test('the local integration does not load or track on a deployed host', () => {
    const { pathname, search, hash } = window.location;
    clientModule.onRouteDidUpdate!({
        location: { pathname, search, hash, state: null, key: 'entry' },
        previousLocation: null,
    });

    expect(window._paq).toBeUndefined();
    expect(document.querySelectorAll('script')).toHaveLength(0);
});
