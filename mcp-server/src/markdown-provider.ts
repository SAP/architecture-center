import fs from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";

import type { ContentProvider } from "./content-provider.js";
import { indexDocument, search, type IndexedDocument } from "./search.js";
import type { ArchitectureDocument, SearchResult } from "./types.js";

interface Index {
    loadedAt: number;
    documents: ArchitectureDocument[];
    searchIndex: IndexedDocument[];
    byId: Map<string, ArchitectureDocument>;
}

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;

export class MarkdownProvider implements ContentProvider {
    private index?: Index;
    private loading?: Promise<Index>;

    /**
     * @param docsPath    Directory containing the markdown documents.
     * @param cacheTtlMs  How long the parsed index is reused before the files are
     *                    re-read. 0 disables caching (useful while editing docs).
     */
    constructor(
        private readonly docsPath: string,
        private readonly cacheTtlMs: number = DEFAULT_CACHE_TTL_MS
    ) {}

    /** Drops the cached index; the next call re-reads all files. */
    invalidate(): void {
        this.index = undefined;
    }

    private async findMarkdownFiles(
        directory: string
    ): Promise<string[]> {
        const entries = await fs.readdir(directory, {
            withFileTypes: true,
        });

        const files: string[] = [];

        for (const entry of entries) {
            const fullPath = path.join(directory, entry.name);

            if (entry.isDirectory()) {
                files.push(
                    ...(await this.findMarkdownFiles(fullPath))
                );
            } else if (
                entry.isFile() &&
                /\.(md|mdx)$/i.test(entry.name)
            ) {
                files.push(fullPath);
            }
        }

        return files;
    }

    private async readDocuments(): Promise<ArchitectureDocument[]> {
        const files = await this.findMarkdownFiles(this.docsPath);
        const documents: ArchitectureDocument[] = [];

        for (const file of files) {
            const rawContent = await fs.readFile(file, "utf-8");
            const { data, content } = matter(rawContent);

            if (
                typeof data.id !== "string" ||
                typeof data.title !== "string" ||
                data.draft === true
            ) {
                continue;
            }

            const relativePath = path.relative(this.docsPath, file);
            const pathParts = relativePath.split(path.sep);

            documents.push({
                id: data.id,
                title: data.title,
                slug: data.slug,
                description: data.description,
                keywords: data.keywords,
                tags: data.tags,
                sidebarPosition: data.sidebar_position,
                architectureId:
                    pathParts.length > 1 ? pathParts[0] : undefined,
                draft: data.draft ?? false,
                filePath: relativePath,
                content,
            });
        }

        return documents;
    }

    private async buildIndex(): Promise<Index> {
        const documents = await this.readDocuments();

        const byId = new Map<string, ArchitectureDocument>();
        for (const doc of documents) {
            if (byId.has(doc.id)) {
                // First one wins, as before; make the clash visible.
                console.warn(
                    `Duplicate document id "${doc.id}": ` +
                    `${doc.filePath} ignored in favour of ${byId.get(doc.id)!.filePath}`
                );
                continue;
            }
            byId.set(doc.id, doc);
        }

        return {
            loadedAt: Date.now(),
            documents,
            searchIndex: documents.map(indexDocument),
            byId
        };
    }

    private async getIndex(): Promise<Index> {
        const fresh =
            this.index !== undefined &&
            Date.now() - this.index.loadedAt < this.cacheTtlMs;

        if (fresh) {
            return this.index!;
        }

        // Concurrent callers share one load instead of each re-reading the disk.
        this.loading ??= this.buildIndex()
            .then(index => {
                this.index = index;
                return index;
            })
            .finally(() => {
                this.loading = undefined;
            });

        return this.loading;
    }

    async getAllDocuments(): Promise<ArchitectureDocument[]> {
        return (await this.getIndex()).documents;
    }

    async searchDocuments(
        query: string
    ): Promise<SearchResult[]> {
        return search((await this.getIndex()).searchIndex, query);
    }

    async getDocument(
        id: string
    ): Promise<ArchitectureDocument | undefined> {
        return (await this.getIndex()).byId.get(id);
    }
}
