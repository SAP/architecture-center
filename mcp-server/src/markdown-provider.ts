import fs from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";

import type { ArchitectureDocument } from "./types.js";

export class MarkdownProvider {
    constructor(private readonly docsPath: string) {}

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

    async getAllDocuments(): Promise<ArchitectureDocument[]> {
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


    async searchDocuments(
        query: string
    ): Promise<ArchitectureDocument[]> {
        const documents = await this.getAllDocuments();

        const searchTerms = query
            .toLowerCase()
            .split(/\s+/)
            .filter(Boolean);

        if (searchTerms.length === 0) {
            return [];
        }

        return documents.filter((doc) => {
            const searchableText = [
            doc.title,
            doc.description,
            ...(doc.keywords ?? []),
            ...(doc.tags ?? []),
            doc.content,
            ]
            .join(" ")
            .toLowerCase();

            return searchTerms.every((term) => searchableText.includes(term));
        });
    }

    async getDocument(
        id: string
    ): Promise<ArchitectureDocument | undefined> {
        const documents = await this.getAllDocuments();

        return documents.find((doc) => doc.id === id);
    }
}