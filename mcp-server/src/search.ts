import type {
    ArchitectureDocument,
    SearchField,
    SearchResult
} from "./types.js";

/**
 * In-memory ranked search over architecture documents.
 *
 * Scoring model:
 *   1. Per query term and document, a raw score: a match in a field adds that field's
 *      weight (title > tags/keywords > description > headings); body matches add a
 *      log-scaled term-frequency score, capped so long documents cannot win on volume.
 *   2. Each term is weighted by its rarity across the corpus (IDF). A word found in
 *      nearly every document ("SAP", "architecture") barely counts; a rare one
 *      ("privately", "sitewise") counts a lot.
 *   3. The sum is multiplied by coverage², where coverage is the share of the query's
 *      total term weight that the document matched. Missing a rare term therefore
 *      costs far more than missing a common one.
 *   4. A title that contains every query term gets a small boost.
 */

const FIELD_WEIGHTS: Record<Exclude<SearchField, "body">, number> = {
    title: 10,
    tags: 6,
    keywords: 6,
    description: 4,
    headings: 3
};

const BODY_TF_CAP = 4;

/** Terms must be at least this long to match as a prefix of a longer word. */
const MIN_PREFIX_LENGTH = 4;

const STOPWORDS = new Set([
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does", "for",
    "from", "how", "i", "in", "is", "it", "of", "on", "or", "should", "that",
    "the", "to", "use", "using", "we", "what", "when", "which", "with", "would",
    // Filler in how-to questions ("how do I set up…", "I want to get started with…").
    "set", "up", "get", "getting", "started", "make", "need", "want", "there",
    "any", "way", "me", "my", "our", "you", "your"
]);

const SNIPPET_LENGTH = 240;

export interface IndexedDocument {
    document: ArchitectureDocument;
    fieldTokens: Record<Exclude<SearchField, "body">, string[]>;
    bodyCounts: Map<string, number>;
    plainText: string;
}

/**
 * Light suffix stripping so related word forms meet on one stem:
 * "integrate", "integrated", "integrating", "integration" -> "integrat";
 * "private", "privately" -> "privat"; "service(s)" -> "servic".
 * Suffixes are only removed if enough of the word remains, to avoid mangling
 * short words ("region", "version" stay as they are).
 */
function stem(token: string): string {
    let word = token;

    if (word.length > 4 && word.endsWith("ies")) {
        word = `${word.slice(0, -3)}y`;
    } else if (
        word.length > 3 &&
        word.endsWith("s") &&
        !/(ss|us|is)$/.test(word)
    ) {
        word = word.slice(0, -1);
    }

    const strip = (suffix: string, minRemaining: number): boolean => {
        if (word.endsWith(suffix) && word.length - suffix.length >= minRemaining) {
            word = word.slice(0, -suffix.length);
            return true;
        }
        return false;
    };

    strip("ly", 5);
    // Only one of these derivational endings, then a trailing "e".
    strip("ion", 5) || strip("ing", 5) || strip("ed", 5);
    strip("e", 4);

    return word;
}

function rawTokens(text: string): string[] {
    return text
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter(token => token.length >= 2);
}

export function tokenize(text: string): string[] {
    return rawTokens(text).map(stem);
}

/** Query terms: unique, stemmed, without stop words (unless nothing else is left). */
export function queryTerms(query: string): string[] {
    const raw = [...new Set(rawTokens(query))];
    const meaningful = raw.filter(token => !STOPWORDS.has(token));
    const chosen = meaningful.length > 0 ? meaningful : raw;

    return [...new Set(chosen.map(stem))];
}

function termMatches(token: string, term: string): boolean {
    return token === term || (term.length >= MIN_PREFIX_LENGTH && token.startsWith(term));
}

function stripMarkdown(markdown: string): string {
    return markdown
        .replace(/^(import|export)\s.*$/gm, " ")
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/<[^>]+>/g, " ")
        .replace(/^#{1,6}\s+/gm, "")
        .replace(/[*_`>|]/g, " ")
        .replace(/[ \t]+/g, " ");
}

function extractHeadings(markdown: string): string {
    return [...markdown.matchAll(/^#{1,6}\s+(.+)$/gm)]
        .map(match => match[1])
        .join(" ");
}

export function indexDocument(document: ArchitectureDocument): IndexedDocument {
    const plainText = stripMarkdown(document.content);

    const bodyCounts = new Map<string, number>();
    for (const token of tokenize(plainText)) {
        bodyCounts.set(token, (bodyCounts.get(token) ?? 0) + 1);
    }

    const unique = (text: string) => [...new Set(tokenize(text))];

    return {
        document,
        plainText,
        bodyCounts,
        fieldTokens: {
            title: unique(document.title),
            tags: unique((document.tags ?? []).join(" ")),
            keywords: unique((document.keywords ?? []).join(" ")),
            description: unique(document.description ?? ""),
            headings: unique(extractHeadings(document.content))
        }
    };
}

function buildSnippet(indexed: IndexedDocument, terms: string[]): string | undefined {
    const sentences = indexed.plainText
        .split(/(?<=[.!?])\s+|\n+/)
        .map(sentence => sentence.trim())
        .filter(sentence => sentence.length > 20);

    let best: string | undefined;
    let bestHits = 0;

    for (const sentence of sentences) {
        const tokens = tokenize(sentence);
        const hits = terms.filter(term =>
            tokens.some(token => termMatches(token, term))
        ).length;

        if (hits > bestHits) {
            best = sentence;
            bestHits = hits;
        }
    }

    const text = best ?? indexed.document.description;
    if (!text) {
        return undefined;
    }

    return text.length > SNIPPET_LENGTH
        ? `${text.slice(0, SNIPPET_LENGTH - 1).trimEnd()}…`
        : text;
}

interface TermHit {
    /** Raw (pre-IDF) score of this term in this document. */
    score: number;
    /** True if the term matched outside the body (title, tags, keywords, ...). */
    strong: boolean;
    /** True if the term matched in the title. */
    inTitle: boolean;
}

/** Score multiplier when the title contains every query term. */
const ALL_TERMS_IN_TITLE_BOOST = 1.25;

export function search(
    index: IndexedDocument[],
    query: string
): SearchResult[] {
    const terms = queryTerms(query);

    if (terms.length === 0) {
        return [];
    }

    // Pass 1: raw per-term hits, plus how many documents each term appears in.
    const documentFrequency: number[] = terms.map(() => 0);
    const hits: (TermHit | undefined)[][] = [];
    const fieldsPerDocument: Set<SearchField>[] = [];

    for (const indexed of index) {
        const row: (TermHit | undefined)[] = [];
        const matchedFields = new Set<SearchField>();

        terms.forEach((term, t) => {
            let score = 0;
            let strong = false;
            let inTitle = false;

            for (const [field, weight] of Object.entries(FIELD_WEIGHTS) as
                [Exclude<SearchField, "body">, number][]) {
                if (indexed.fieldTokens[field].some(token => termMatches(token, term))) {
                    score += weight;
                    strong = true;
                    inTitle ||= field === "title";
                    matchedFields.add(field);
                }
            }

            let termFrequency = 0;
            for (const [token, count] of indexed.bodyCounts) {
                if (termMatches(token, term)) {
                    termFrequency += count;
                }
            }
            if (termFrequency > 0) {
                score += Math.min(1 + Math.log(termFrequency), BODY_TF_CAP);
                matchedFields.add("body");
            }

            if (score > 0) {
                row[t] = { score, strong, inTitle };
                documentFrequency[t]++;
            }
        });

        hits.push(row);
        fieldsPerDocument.push(matchedFields);
    }

    // Rarer terms weigh more (BM25-style IDF; always positive).
    const total = index.length;
    const idf = documentFrequency.map(df =>
        Math.log(1 + (total - df + 0.5) / (df + 0.5))
    );
    const totalIdf = idf.reduce((sum, value) => sum + value, 0);

    // Pass 2: weight by rarity and by how much of the query each document covers.
    const results: SearchResult[] = [];

    index.forEach((indexed, i) => {
        const row = hits[i];
        const matchedTerms: string[] = [];
        let score = 0;
        let matchedIdf = 0;
        let strongIdf = 0;

        terms.forEach((term, t) => {
            const hit = row[t];
            if (!hit) {
                return;
            }
            matchedTerms.push(term);
            score += hit.score * idf[t];
            matchedIdf += idf[t];
            if (hit.strong) {
                strongIdf += idf[t];
            }
        });

        if (matchedTerms.length === 0) {
            return;
        }

        const coverage = matchedIdf / totalIdf;
        const allInTitle = terms.every((_, t) => row[t]?.inTitle);
        const boost = allInTitle ? ALL_TERMS_IN_TITLE_BOOST : 1;

        results.push({
            document: indexed.document,
            score: Math.round(score * coverage * coverage * boost * 100) / 100,
            matchedTerms,
            matchedFields: [...fieldsPerDocument[i]],
            coverage: Math.round(coverage * 100) / 100,
            strongCoverage: Math.round((strongIdf / totalIdf) * 100) / 100,
            snippet: buildSnippet(indexed, matchedTerms)
        });
    });

    return results.sort((a, b) =>
        b.score - a.score || a.document.title.localeCompare(b.document.title)
    );
}
