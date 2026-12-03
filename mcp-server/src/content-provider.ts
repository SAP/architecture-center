import type { ArchitectureDocument } from "./types.js";

export interface ContentProvider {
  getAllDocuments(): Promise<ArchitectureDocument[]>;

  searchDocuments(
    query: string
  ): Promise<ArchitectureDocument[]>;

  getDocument(
    id: string
  ): Promise<ArchitectureDocument | undefined>;
}