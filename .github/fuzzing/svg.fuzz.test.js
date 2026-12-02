const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fc = require('fast-check');
const { JSDOM } = require('jsdom');
const { fuzzParameters } = require('./config');
const { xmlEscape, toThumbnailFileName } = require('../../src/_scripts/_export-drawios/sanitize');
const { watermarkSvg } = require('../../src/_scripts/_export-drawios/watermark');

// XML 1.0 permits these code points. The oracle accounts for the line-ending
// and attribute-value normalization specified by XML. This is a test of
// escaping metadata, not a claim that arbitrary source SVGs are sanitized.
const xmlCodePoint = fc.oneof(
    fc.constantFrom(9, 10, 13, 34, 38, 39, 60, 62),
    fc.integer({ min: 0x20, max: 0xd7ff }),
    fc.integer({ min: 0xe000, max: 0xfffd }),
    fc.integer({ min: 0x10000, max: 0x10ffff }),
);
const xmlText = fc.array(xmlCodePoint, { maxLength: 128 })
    .map((points) => String.fromCodePoint(...points));
const hostileValues = [
    ']]></text><script>alert(1)</script><text><![CDATA[x',
    '"/><image href="https://example.invalid/pixel" onload="alert(1)"/>',
    '&lt;script&gt;alert(1)&lt;/script&gt;',
    '" onload="alert(1)',
    "Price $& $' $` $$ < > & \" '",
    'metadata\nwith\ttabs',
    'metadata\r\nwith\rcarriage returns',
];

// No runScripts/resources option: parsing the generated SVG cannot execute
// scripts, load an image, or make network requests. Reuse one window to bound
// DOM overhead while constructing a fresh XML document for each case.
const dom = new JSDOM();
const parser = new dom.window.DOMParser();

function parseSvg(source) {
    const document = parser.parseFromString(source, 'image/svg+xml');
    assert.equal(document.getElementsByTagName('parsererror').length, 0, 'escaped metadata must produce well-formed XML');
    assert.equal(document.documentElement.localName, 'svg');
    return document;
}

function xmlNormalizedText(value) {
    return value.replace(/\r\n?/g, '\n');
}

function elementStructure(element) {
    return {
        name: element.localName,
        namespace: element.namespaceURI,
        attributes: [...element.attributes].map(({ name, value }) => [name, value])
            .sort(([left], [right]) => left.localeCompare(right)),
        children: [...element.children].map(elementStructure),
    };
}

test('XML escaping preserves generated metadata as text and a single attribute', () => {
    fc.assert(fc.property(xmlText, (value) => {
        const escaped = xmlEscape(value);
        const document = parseSvg('<svg xmlns="http://www.w3.org/2000/svg"><g id="original">'
            + '<text id="metadata" data-value="' + escaped + '">' + escaped + '</text></g></svg>');
        assert.equal(document.querySelectorAll('*').length, 3, 'metadata must not introduce elements');
        const element = document.getElementById('metadata');
        assert.equal(element.attributes.length, 2, 'metadata must not introduce attributes');
        assert.equal(element.textContent, xmlNormalizedText(value));
        // XML attribute-value normalization turns literal tabs/newlines into spaces.
        assert.equal(element.getAttribute('data-value'), xmlNormalizedText(value).replace(/[\t\n]/g, ' '));
        assert.equal(element.children.length, 0);
        assert.equal(document.getElementById('original').children.length, 1);
    }), fuzzParameters({ examples: hostileValues.map((value) => [value]) }));
});

test('thumbnail names stay within one path segment on POSIX and Windows', () => {
    fc.assert(fc.property(xmlText, (title) => {
        // The exporter appends a suffix: an empty or dot-only stem therefore
        // cannot become the current/parent directory itself.
        const filename = toThumbnailFileName(title) + '.png';
        for (const [implementation, root] of [[path.posix, '/thumbnails'], [path.win32, path.win32.resolve('C:/thumbnails')]]) {
            assert.equal(implementation.basename(filename), filename);
            assert.equal(implementation.dirname(implementation.resolve(root, filename)), root);
        }
    }), fuzzParameters({ examples: [
        ['../../etc/passwd'], ['..\\..\\windows\\system32'], ['C:\\Windows\\file'],
        ['/absolute/path'], ['\\\\server\\share'], ['..'], [''], ['SAP: Data Cloud'],
    ] }));
});

const originalSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="1000" viewBox="0 0 1500 1000">'
    + '<g><rect id="original-shape" width="10" height="10"/>'
    + '<text id="original-text">Original &amp; text</text></g></svg>';
const trustedOptions = {
    logoSvg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    qrSvgContent: '<path id="qr-code" d="M0 0h1v1z"/>',
    backgroundColor: '#ffffff',
};
const originalDocument = parseSvg(originalSvg);
const originalShape = elementStructure(originalDocument.getElementById('original-shape'));
const originalText = elementStructure(originalDocument.getElementById('original-text'));
const baseline = elementStructure(parseSvg(watermarkSvg(originalSvg, {
    ...trustedOptions, title: 'title', lastUpdated: 'date', smallSlug: 'slug',
})).documentElement);

test('assembled SVG preserves its diagram and layout while hostile metadata stays inert', () => {
    fc.assert(fc.property(fc.record({ title: xmlText, date: xmlText, slug: xmlText }), (metadata) => {
        // Sentinels distinguish metadata whitespace from the formatting added
        // by the watermark template, so trim cannot hide a changed input.
        const title = 'TITLE_START[' + metadata.title + ']TITLE_END';
        const lastUpdated = 'DATE_START[' + metadata.date + ']DATE_END';
        const smallSlug = 'SLUG_START[' + metadata.slug + ']SLUG_END';
        const document = parseSvg(watermarkSvg(originalSvg, { ...trustedOptions, title, lastUpdated, smallSlug }));
        assert.deepEqual(elementStructure(document.documentElement), baseline, 'metadata must not change XML elements, attributes, or layout');
        const texts = [...document.getElementsByTagName('text')];
        assert.equal(document.getElementById('original-text').textContent, 'Original & text');
        assert.equal(document.getElementById('drawio-title').textContent.trim(), xmlNormalizedText(title));
        assert.equal(texts[2].textContent.trim(), 'Architecture Center');
        assert.equal(texts[3].textContent.trim(), 'Last update on ' + xmlNormalizedText(lastUpdated));
        assert.equal(texts[4].textContent.trim(), xmlNormalizedText(smallSlug));
        assert.equal(document.documentElement.getAttribute('viewBox'), '-20 -20 1540 1189');
        assert.equal(document.documentElement.getAttribute('width'), '1540');
        assert.equal(document.documentElement.getAttribute('height'), '1189');
        assert.deepEqual(elementStructure(document.getElementById('original-shape')), originalShape);
        assert.deepEqual(elementStructure(document.getElementById('original-text')), originalText);
        assert.equal(document.querySelectorAll('#original-shape').length, 1);
        assert.equal(document.querySelectorAll('#qr-code').length, 1);
    }), fuzzParameters({ examples: hostileValues.map((value) => [{ title: value, date: value, slug: value }]) }));
});

test.after(() => dom.window.close());
