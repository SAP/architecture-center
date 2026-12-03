import path from "node:path";
import { MarkdownProvider } from "./markdown-provider.js";

const docsPath = path.resolve("../docs/ref-arch");
const provider = new MarkdownProvider(docsPath);

// Test search
const results = await provider.searchDocuments(
  "AWS data integration"
);

console.log("Search results:", results.length);

console.table(
  results.map((doc) => ({
    id: doc.id,
    title: doc.title,
    architectureId: doc.architectureId,
  }))
);

// Test retrieval by ID
const document = await provider.getDocument("b27373");

console.log("Retrieved document:", document?.title);