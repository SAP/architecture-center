import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveContentPath } from "./content-path.js";
import { MarkdownProvider } from "./markdown-provider.js";
import { findRelatedDocuments } from "./search.js";
import type { ContentProvider } from "./content-provider.js";
import type { ArchitectureDocument, SearchResult } from "./types.js";

const DEFAULT_SEARCH_LIMIT = 10;
const MAX_SEARCH_LIMIT = 50;
const DEFAULT_RELATED_LIMIT = 5;
const MAX_RELATED_LIMIT = 20;

// Upper bounds on tool arguments, far above real use (longest tag: 17 characters,
// at most 7 tags per document, ids under 10 characters). They keep a hostile or
// buggy client from making the server validate or echo back huge inputs.
const MAX_QUERY_LENGTH = 500;
const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 50;
const MAX_ID_LENGTH = 100;

const ARCHIVE_TAG = "archive";
const DEMO_TAG = "demo";

/** Public address of the Architecture Center site; override with SITE_URL. */
const SITE_URL = (process.env.SITE_URL?.trim() || "https://architecture.learning.sap.com")
    .replace(/\/+$/, "");

/**
 * The site serves documents under /docs (docusaurus.config.js: routeBasePath 'docs'),
 * so a page with `slug: /ref-arch/abc123` lives at <site>/docs/ref-arch/abc123.
 */
const DOCS_ROUTE = "/docs";

/** Link to the document's page on the Architecture Center site. */
function pageUrl(document: ArchitectureDocument): string {
    return `${SITE_URL}${DOCS_ROUTE}${document.slug ?? `/ref-arch/${document.id}`}`;
}

/**
 * Below this share of the query's (rarity-weighted) terms matched in titles, tags,
 * keywords, descriptions or headings, the best result is considered a weak match.
 *
 * Calibrated on the questions in test/eval.ts (`npm run eval`): good answers score
 * 0.85-1.00, while "only archived guidance exists" and "not covered" questions score
 * at most 0.61. 0.7 sits between them. Re-check it whenever questions are added.
 */
const LOW_CONFIDENCE_THRESHOLD = 0.7;

const LOW_CONFIDENCE_NOTE =
    "No current architecture in the Architecture Center clearly covers this query: even the best " +
    "result matches only generic parts of it. Tell the user this explicitly. Do not present these " +
    "results as solutions to the question; at most mention them as loosely related, and say so.";

const ARCHIVED_WARNING =
    "This content has been archived. It describes a retired or obsolete approach and is no longer " +
    "maintained or supported by SAP. It remains available for reference only and should not be " +
    "relied on as current guidance. Do not recommend it as an option, and do not put it in " +
    "recommendation or decision tables; mention it only as archived background, clearly labeled.";

function hasTag(document: ArchitectureDocument, tag: string): boolean {
    return (document.tags ?? []).some(t => String(t).toLowerCase() === tag);
}

/**
 * A top-level reference architecture is the readme directly inside its RA folder
 * (e.g. "RA0004/readme.md"); anything deeper is a sub-page of that architecture.
 */
function isTopLevel(document: ArchitectureDocument): boolean {
    return document.filePath.split(/[\\/]/).length === 2;
}

/** Archived documents describe retired approaches and are not current guidance. */
function isArchived(document: ArchitectureDocument): boolean {
    return hasTag(document, ARCHIVE_TAG);
}

/** Tags (lowercased) with the number of documents using each, most used first. */
function tagCounts(documents: ArchitectureDocument[]): { tag: string; documents: number }[] {
    const counts = new Map<string, number>();

    for (const doc of documents) {
        const unique = new Set((doc.tags ?? []).map(tag => String(tag).toLowerCase()));
        for (const tag of unique) {
            counts.set(tag, (counts.get(tag) ?? 0) + 1);
        }
    }

    return [...counts]
        .map(([tag, count]) => ({ tag, documents: count }))
        .sort((a, b) => b.documents - a.documents || a.tag.localeCompare(b.tag));
}

/**
 * Creates the provider that serves the repository's reference architectures.
 * Create it once and share it across servers so the parsed index is cached.
 *
 * DOCS_CACHE_TTL_SECONDS controls how long the index is reused (default 300);
 * set it to 0 to re-read the docs on every call while editing them.
 *
 * @param docsPath  Directory of documents; see resolveContentPath() for how the
 *                  default is chosen (DOCS_PATH, repository docs, bundled snapshot).
 */
export function createDefaultProvider(
    docsPath: string = resolveContentPath().path
): ContentProvider {
    const ttlSeconds = Number(process.env.DOCS_CACHE_TTL_SECONDS ?? 300);

    return new MarkdownProvider(
        docsPath,
        Number.isFinite(ttlSeconds) && ttlSeconds >= 0 ? ttlSeconds * 1000 : undefined
    );
}

export function createServer(provider: ContentProvider): McpServer {

    const server = new McpServer({
        name: "sap-architecture-center",
        version: "0.1.0"
    });

    server.registerTool(
        "search_architectures",
        {
            title: "Search Architectures",
            description:
                "Search SAP reference architectures. The documents are in English: always search " +
                "with English terms, even if the user writes in another language. " +
                "When you mention an architecture, use its title and link it with its `url`; " +
                "never cite internal identifiers such as ids or folder names (e.g. RA0029). " +
                "Base your answer only on the returned " +
                "content; if you add general knowledge, label it clearly as not coming from the " +
                "Architecture Center. Results are ranked by relevance " +
                "(matches in title, tags and keywords count more than matches in the body) " +
                "and each includes the matched fields and a snippet. Documents matching " +
                "more of the query terms rank higher; common words are ignored. " +
                "Each result has a `kind`: \"architecture\" (a top-level reference architecture) or " +
                "\"page\" (a sub-page of one, linked via `partOf`). The default scope \"all\" " +
                "returns both and is usually right: the most topic-specific content (e.g. an " +
                "AWS-specific page inside a multi-cloud architecture) is often a sub-page. Use " +
                "scope \"architectures\" only when the user wants a high-level list of whole " +
                "architectures; it hides sub-pages, so specific matches may disappear. " +
                "Archived architectures (tag \"archive\": retired or obsolete approaches no longer " +
                "maintained or supported by SAP, not current guidance) are excluded by default; " +
                "set `includeArchived` to include them. Results flagged `archived: true` must not " +
                "be presented as current guidance or recommended; mention them only as clearly " +
                "labeled archived background. " +
                "Pass `tags` (see list_tags) to restrict results to architectures that have " +
                "ALL of the given tags, e.g. tags [\"aws\"] for AWS-focused architectures. " +
                "The response reports `totalMatches` and `strongMatches`: strong matches hit a " +
                "title, tag, keyword, description or heading, while the rest only mention the " +
                "terms in the body, so prefer strong matches. `confidence` is \"low\" when even " +
                "the best result matches only part of the query; then say that no current " +
                "architecture covers it instead of presenting the results as answers. " +
                "Returns up to `limit` results (default 10); if `nextOffset` is set in the " +
                "response, call again with that `offset` to get the following results. " +
                "Use get_architecture with a result's id to read the full document.",
            inputSchema: {
                query: z.string().min(1).max(MAX_QUERY_LENGTH).describe("Architecture search query, in English"),
                tags: z.array(z.string().min(1).max(MAX_TAG_LENGTH)).max(MAX_TAGS).optional()
                    .describe("Only return architectures that have all of these tags (case-insensitive). Use list_tags to see valid tags."),
                includeArchived: z.boolean().optional()
                    .describe("Also return archived (retired/obsolete, unsupported) architectures. Default false."),
                scope: z.enum(["all", "architectures"]).optional()
                    .describe("\"architectures\" returns only top-level reference architectures, hiding their sub-pages (which often hold the most specific content); \"all\" (default) returns both."),
                limit: z.number().int().min(1).max(MAX_SEARCH_LIMIT).optional()
                    .describe(`Maximum number of results to return (default ${DEFAULT_SEARCH_LIMIT}, max ${MAX_SEARCH_LIMIT})`),
                offset: z.number().int().min(0).optional()
                    .describe("Number of top-ranked results to skip, for paging (default 0)")
            },
            annotations: {
                readOnlyHint: true
            }
        },
        async ({ query, tags, scope = "all", includeArchived = false, limit = DEFAULT_SEARCH_LIMIT, offset = 0 }) => {

            let matches = await provider.searchDocuments(query);

            let unknownTags: string[] = [];

            const wanted = [...new Set((tags ?? []).map(tag => tag.toLowerCase()))];

            if (wanted.length > 0) {
                const known = new Set(
                    tagCounts(await provider.getAllDocuments()).map(entry => entry.tag)
                );
                unknownTags = wanted.filter(tag => !known.has(tag));

                matches = matches.filter(match => {
                    const docTags = new Set(
                        (match.document.tags ?? []).map(tag => String(tag).toLowerCase())
                    );
                    return wanted.every(tag => docTags.has(tag));
                });
            }

            // Placeholder/demo pages are never useful answers; only show them when
            // explicitly asked for via the "demo" tag.
            if (!wanted.includes(DEMO_TAG)) {
                matches = matches.filter(match => !hasTag(match.document, DEMO_TAG));
            }

            if (scope === "architectures") {
                matches = matches.filter(match => isTopLevel(match.document));
            }

            // Archived content is retired guidance: hide it unless explicitly requested
            // (includeArchived, or filtering by the "archive" tag itself).
            let archivedExcluded = 0;
            let bestHiddenArchived: SearchResult | undefined;
            if (!includeArchived && !wanted.includes(ARCHIVE_TAG)) {
                const current = matches.filter(match => !isArchived(match.document));
                archivedExcluded = matches.length - current.length;
                bestHiddenArchived = matches.find(match => isArchived(match.document));
                matches = current;
            }

            // How well does the best result actually match the query? A low value means
            // key terms are missing or only appear in the body, so the results may not be
            // real answers (e.g. only generic words matched).
            const topStrongCoverage = matches[0]?.strongCoverage;
            const lowConfidence =
                topStrongCoverage !== undefined && topStrongCoverage < LOW_CONFIDENCE_THRESHOLD;
            const archivedIsBetter =
                lowConfidence &&
                bestHiddenArchived !== undefined &&
                bestHiddenArchived.strongCoverage >= LOW_CONFIDENCE_THRESHOLD;

            const strongMatches = matches.filter(match =>
                match.matchedFields.some(field => field !== "body")
            ).length;

            // Sub-pages point back to the architecture they belong to.
            const architectures = new Map<string, { id: string; title: string; url: string }>();
            for (const doc of await provider.getAllDocuments()) {
                if (isTopLevel(doc) && doc.architectureId) {
                    architectures.set(doc.architectureId, { id: doc.id, title: doc.title, url: pageUrl(doc) });
                }
            }

            const results = matches.slice(offset, offset + limit).map(match => {
                const topLevel = isTopLevel(match.document);
                const parent = match.document.architectureId
                    ? architectures.get(match.document.architectureId)
                    : undefined;

                return {
                    id: match.document.id,
                    title: match.document.title,
                    url: pageUrl(match.document),
                    kind: topLevel ? "architecture" : "page",
                    ...(!topLevel && parent ? { partOf: parent } : {}),
                    description: match.document.description,
                    tags: match.document.tags,
                    archived: isArchived(match.document),
                    score: match.score,
                    matchedTerms: match.matchedTerms,
                    matchedFields: match.matchedFields,
                    snippet: match.snippet
                };
            });

            return {
                content: [{
                    type: "text",
                    text: JSON.stringify({
                        query,
                        ...(tags && tags.length > 0 ? { tags } : {}),
                        ...(unknownTags.length > 0
                            ? { unknownTags, note: "These tags do not exist; call list_tags for valid ones." }
                            : {}),
                        totalMatches: matches.length,
                        strongMatches,
                        ...(topStrongCoverage !== undefined
                            ? { confidence: lowConfidence ? "low" : "high" }
                            : {}),
                        ...(lowConfidence
                            ? { confidenceNote: LOW_CONFIDENCE_NOTE }
                            : {}),
                        ...(archivedIsBetter && bestHiddenArchived
                            ? {
                                archivedBetterMatch: {
                                    id: bestHiddenArchived.document.id,
                                    title: bestHiddenArchived.document.title
                                },
                                archivedBetterMatchNote:
                                    "No current architecture covers this closely; the best match is " +
                                    "archived (retired content). Tell the user this explicitly. " +
                                    "Mention the archived architecture only as labeled background, " +
                                    "never as a recommendation or in a decision table. " +
                                    "Set includeArchived to true to read it."
                            }
                            : {}),
                        ...(results.some(result => result.archived)
                            ? { archivedWarning: ARCHIVED_WARNING }
                            : {}),
                        ...(archivedExcluded > 0
                            ? { archivedExcluded, archivedNote: "Archived (retired/obsolete) architectures were left out; set includeArchived to true to include them." }
                            : {}),
                        returned: results.length,
                        offset,
                        nextOffset: offset + results.length < matches.length
                            ? offset + results.length
                            : null,
                        results
                    }, null, 2)
                }]
            };
        }
    );

    server.registerTool(
        "list_tags",
        {
            title: "List Tags",
            description:
                "List all tags used by SAP reference architecture documents, with the number " +
                "of documents per tag (most used first). Use these values in the `tags` " +
                "filter of search_architectures to narrow a search, e.g. cloud provider, " +
                "topic or technology tags.",
            inputSchema: {},
            annotations: {
                readOnlyHint: true
            }
        },
        async () => {
            const tags = tagCounts(await provider.getAllDocuments());

            return {
                content: [{
                    type: "text",
                    text: JSON.stringify({ totalTags: tags.length, tags }, null, 2)
                }]
            };
        }
    );

    server.registerTool(
        "get_architecture",
        {
            title: "Get Architecture",
            description:
                "Retrieve the complete content and metadata of a SAP reference architecture by its " +
                "document ID. Base your answer only on this content; if you add general knowledge, " +
                "label it clearly as not coming from the Architecture Center. " +
                "If the document is archived, the response starts with `archived: true` " +
                "and a `warning`: archived content is retired or obsolete and must not be presented " +
                "as current guidance.",
            inputSchema: {
                id: z.string().min(1).max(MAX_ID_LENGTH).describe("Architecture document ID")
            },
            annotations: {
                readOnlyHint: true
            }
        },
        async ({ id }) => {

            const document = await provider.getDocument(id);

            if (!document) {
                return {
                    isError: true,
                    content: [{
                        type: "text",
                        text: `Architecture not found: ${id}`
                    }]
                };
            }

            const archived = isArchived(document);

            // Only what a reader needs: internal fields (file path, folder name, sort
            // order, draft flag) are left out. The content comes last.
            const all = await provider.getAllDocuments();
            const parent = isTopLevel(document)
                ? undefined
                : all.find(doc => isTopLevel(doc) && doc.architectureId === document.architectureId);

            return {
                content: [{
                    type: "text",
                    // The warning comes first so it is read before the content.
                    text: JSON.stringify({
                        ...(archived ? { archived: true, warning: ARCHIVED_WARNING } : {}),
                        id: document.id,
                        title: document.title,
                        url: pageUrl(document),
                        kind: isTopLevel(document) ? "architecture" : "page",
                        ...(parent ? { partOf: { id: parent.id, title: parent.title, url: pageUrl(parent) } } : {}),
                        description: document.description,
                        tags: document.tags,
                        keywords: document.keywords,
                        content: document.content
                    }, null, 2)
                }]
            };
        }
    );

    server.registerTool(
        "get_related_architectures",
        {
            title: "Get Related Architectures",
            description:
                "Given a SAP reference architecture document ID, find other architectures that are related or similar. " +
                "Useful for exploring: 'I found architecture X, what else is similar?' " +
                "Relatedness is based on shared tags (rarer tags signal stronger relation), shared keywords, " +
                "and title/description similarity. Each result includes a relatedness score and the signals " +
                "that contributed (shared tags, keywords, similarity). " +
                "When you mention an architecture, use its title and link it with its `url`; " +
                "never cite internal identifiers such as ids or folder names. " +
                "Archived architectures (retired/obsolete, not current guidance) are excluded by default; " +
                "set `includeArchived` to include them. Results flagged `archived: true` must not be " +
                "presented as current guidance.",
            inputSchema: {
                id: z.string().min(1).describe("Architecture document ID to find related documents for"),
                includeArchived: z.boolean().optional()
                    .describe("Also return archived (retired/obsolete, unsupported) architectures. Default false."),
                limit: z.number().int().min(1).max(MAX_RELATED_LIMIT).optional()
                    .describe(`Maximum number of related architectures to return (default ${DEFAULT_RELATED_LIMIT}, max ${MAX_RELATED_LIMIT})`)
            },
            annotations: {
                readOnlyHint: true
            }
        },
        async ({ id, includeArchived = false, limit = DEFAULT_RELATED_LIMIT }) => {

            const sourceDocument = await provider.getDocument(id);

            if (!sourceDocument) {
                return {
                    isError: true,
                    content: [{
                        type: "text",
                        text: `Architecture not found: ${id}`
                    }]
                };
            }

            const allDocuments = await provider.getAllDocuments();
            let related = findRelatedDocuments(sourceDocument, allDocuments);

            // Filter out demo pages unless explicitly requested
            related = related.filter(r => !hasTag(r.document, DEMO_TAG));

            // Filter archived documents unless requested
            let archivedExcluded = 0;
            if (!includeArchived) {
                const current = related.filter(r => !isArchived(r.document));
                archivedExcluded = related.length - current.length;
                related = current;
            }

            const totalRelated = related.length;
            related = related.slice(0, limit);

            // Build parent lookup for sub-pages
            const architectures = new Map<string, { id: string; title: string; url: string }>();
            for (const doc of allDocuments) {
                if (isTopLevel(doc) && doc.architectureId) {
                    architectures.set(doc.architectureId, { id: doc.id, title: doc.title, url: pageUrl(doc) });
                }
            }

            const results = related.map(r => {
                const topLevel = isTopLevel(r.document);
                const parent = r.document.architectureId
                    ? architectures.get(r.document.architectureId)
                    : undefined;

                return {
                    id: r.document.id,
                    title: r.document.title,
                    url: pageUrl(r.document),
                    kind: topLevel ? "architecture" : "page",
                    ...(!topLevel && parent ? { partOf: parent } : {}),
                    description: r.document.description,
                    tags: r.document.tags,
                    archived: isArchived(r.document),
                    relatednessScore: r.relatednessScore,
                    sharedTags: r.sharedTags,
                    sharedKeywords: r.sharedKeywords,
                    signals: r.signals
                };
            });

            return {
                content: [{
                    type: "text",
                    text: JSON.stringify({
                        sourceId: sourceDocument.id,
                        sourceTitle: sourceDocument.title,
                        totalRelated,
                        returned: results.length,
                        ...(archivedExcluded > 0
                            ? { archivedExcluded, archivedNote: "Archived (retired/obsolete) architectures were left out; set includeArchived to true to include them." }
                            : {}),
                        ...(results.some(r => r.archived)
                            ? { archivedWarning: ARCHIVED_WARNING }
                            : {}),
                        results
                    }, null, 2)
                }]
            };
        }
    );

    return server;
}
