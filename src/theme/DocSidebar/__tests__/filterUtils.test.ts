import {
    countUniqueDocsInItems,
    DocIdToTagsMap,
    extractHexId,
    findDocIdFromPath,
    getItemDocId,
    SidebarItem,
} from '../filterUtils';

// Reference architecture IDs are six lowercase letters or digits. Most happen
// to be hex (a22904), but some are not (5hj89h, a45y7d, jfhsd9, 356shj).
const docIdToTags: DocIdToTagsMap = {
    'ref-arch/RA0001/a22904': { tags: ['appdev'], lastUpdateDate: '2026-11-01' },
    'ref-arch/RA0039/5hj89h': { tags: ['data', 'bdc'], lastUpdateDate: '2026-11-24' },
    'ref-arch/RA0039/sap-lakehouse/0124a3': { tags: ['data'], lastUpdateDate: '2026-11-28' },
};

const sidebar: SidebarItem[] = [
    {
        type: 'category',
        label: 'SAP Business AI Platform',
        href: '/docs/ref-arch/5hj89h',
        items: [
            {
                type: 'link',
                label: 'SAP Lakehouse',
                href: '/docs/ref-arch/0124a3',
                docId: 'ref-arch/RA0039/sap-lakehouse/0124a3',
            },
        ],
    },
];

describe('reference architecture IDs that are not hex', () => {
    it('extracts any six-character [a-z0-9] ID from the end of a path', () => {
        expect(extractHexId('/docs/ref-arch/a22904')).toBe('a22904');
        expect(extractHexId('/docs/ref-arch/5hj89h')).toBe('5hj89h');
        expect(extractHexId('ref-arch/RA0039/5hj89h')).toBe('5hj89h');
    });

    it('does not take the tail of a longer path segment as an ID', () => {
        expect(extractHexId('/docs/ref-arch')).toBeNull();
        expect(extractHexId('/docs/community/contribution')).toBeNull();
    });

    it('finds the document for a page URL with a non-hex ID', () => {
        expect(findDocIdFromPath('/docs/ref-arch/a22904', docIdToTags)).toBe('ref-arch/RA0001/a22904');
        expect(findDocIdFromPath('/docs/ref-arch/5hj89h', docIdToTags)).toBe('ref-arch/RA0039/5hj89h');
        expect(findDocIdFromPath('/docs/ref-arch/5hj89h/', docIdToTags)).toBe('ref-arch/RA0039/5hj89h');
    });

    it('matches an ID only against a whole document ID segment', () => {
        expect(findDocIdFromPath('/docs/community/cookie', { 'community/01-cookie': { tags: [], lastUpdateDate: null } })).toBeNull();
    });

    it('resolves the linked document of a category with a non-hex ID', () => {
        expect(getItemDocId(sidebar[0], docIdToTags)).toBe('ref-arch/RA0039/5hj89h');
    });

    it('counts the category page of a non-hex ID in the result count', () => {
        expect(countUniqueDocsInItems(sidebar, docIdToTags)).toBe(2);
    });
});
