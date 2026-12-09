export interface ArchitectureDocument {
  id: string;
  title: string;
  slug?: string;
  description?: string;
  keywords?: string[];
  tags?: string[];
  sidebarPosition?: number;
  architectureId?: string;
  parentId?: string;
  draft?: boolean;
  filePath: string;
  content: string;
}

/** Document fields that a search term can match in. */
export type SearchField =
  | "title"
  | "tags"
  | "keywords"
  | "description"
  | "headings"
  | "body";

export interface SearchResult {
  document: ArchitectureDocument;
  /** Relevance score; only meaningful relative to other results of the same query. */
  score: number;
  /** Query terms (after stop-word removal and normalization) found in this document. */
  matchedTerms: string[];
  /** Fields in which at least one query term matched. */
  matchedFields: SearchField[];
  /**
   * Share (0-1) of the query's total term weight that this document matched.
   * Weighted by term rarity: matching "privately" counts more than matching "SAP".
   */
  coverage: number;
  /** Like coverage, but counting only terms matched outside the body (title, tags, ...). */
  strongCoverage: number;
  /** Short excerpt showing the best match in context. */
  snippet?: string;
}
