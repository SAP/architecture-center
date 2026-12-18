/**
 * Script to generate a JSON file with all blog posts
 * This runs as part of the build process to make blog data available to the landing page
 */

const fs = require('fs');
const path = require('path');
const yaml = require(require.resolve('js-yaml', { paths: [require.resolve('front-matter')] }));
const { parseYamlFrontMatter } = require('./_yaml-frontmatter');

// Read all blog post files
const blogDir = path.join(__dirname, '../../news');
const outputPath = path.join(__dirname, '../data/latest-news.json');

// Load the author directory so we can resolve handles (e.g. "AdiPleyer") to
// their display names (e.g. "Adi Pleyer") for the landing page spotlight.
const authorsPath = path.join(blogDir, 'authors.yml');
const safeSchema = yaml.DEFAULT_SAFE_SCHEMA || yaml.DEFAULT_SCHEMA;
let authorsMap = {};
try {
    authorsMap = yaml.load(fs.readFileSync(authorsPath, 'utf-8'), { schema: safeSchema }) || {};
} catch (e) {
    console.warn(`Could not load authors.yml: ${e.message}`);
}

// Resolve an author handle to its display name, falling back to the handle.
// Handles may occasionally be inline objects ({ name, ... }) instead of strings.
const resolveAuthorName = (handle) => {
    if (handle && typeof handle === 'object') return handle.name || '';
    return (authorsMap[handle] && authorsMap[handle].name) || handle;
};

// Ensure the data directory exists
const dataDir = path.dirname(outputPath);
if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
}

// Get all markdown files from blog directory
const files = fs.readdirSync(blogDir)
    .filter(file => file.endsWith('.md'))
    .map(file => {
        const filePath = path.join(blogDir, file);
        const content = fs.readFileSync(filePath, 'utf-8');
        const { data: frontMatter } = parseYamlFrontMatter(content);
        
        // Extract date and slug from filename (format: YYYY-MM-DD-slug.md)
        const dateMatch = file.match(/^(\d{4})-(\d{2})-(\d{2})-(.+)\.md$/);
        let date = '';
        let permalink = `/news/${file.replace('.md', '')}`;
        
        if (dateMatch) {
            const [, year, month, day, slug] = dateMatch;
            date = `${year}-${month}-${day}`;
            // Docusaurus blog URL format: /news/YYYY/MM/DD/slug
            permalink = `/news/${year}/${month}/${day}/${slug}`;
        }
        
        // Docusaurus accepts `authors` as an array, a single handle string, or
        // a single inline author object. Normalize to an array so .map() is safe
        // and one post using single-author metadata cannot break the whole build.
        const rawAuthors = frontMatter.authors || [];
        const authors = Array.isArray(rawAuthors) ? rawAuthors : [rawAuthors];

        return {
            id: file.replace('.md', ''),
            title: frontMatter.title || 'Untitled',
            description: frontMatter.description || '',
            date: date || frontMatter.date || new Date().toISOString().split('T')[0],
            authors: authors,
            authorNames: authors.map(resolveAuthorName),
            permalink: permalink,
            image: frontMatter.spotlight_image || frontMatter.image || null,
        };
    });

// Sort by date (newest first) - include all posts
const latestPosts = files
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .map(post => ({
        ...post,
        formattedDate: new Date(post.date).toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            // post.date is a plain YYYY-MM-DD string, which Date parses as UTC midnight.
            // Format it in UTC too, otherwise it shows the previous day west of UTC.
            timeZone: 'UTC'
        })
    }));

// Write to JSON file
fs.writeFileSync(outputPath, JSON.stringify(latestPosts, null, 2));

console.log(`✅ Generated latest-news.json with ${latestPosts.length} posts`);
console.log('Posts:', latestPosts.map(p => `${p.date} - ${p.title}`).join('\n       '));
