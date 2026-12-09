import type { ArchitectureDocument, SearchResult } from "./types.js";

export interface ContentProvider {
  getAllDocuments(): Promise<ArchitectureDocument[]>;

  /** Returns all matching documents, best match first. */
  searchDocuments(
    query: string
  ): Promise<SearchResult[]>;

  getDocument(
    id: string
  ): Promise<ArchitectureDocument | undefined>;
}
