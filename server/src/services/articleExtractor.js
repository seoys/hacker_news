import { extract as defaultExtract } from '@extractus/article-extractor';
import { htmlToText, truncate } from '../util/html.js';

export function createArticleExtractor({
  timeoutMs = 10000,
  maxChars = 6000,
  extractImpl = defaultExtract,
  userAgent = 'Mozilla/5.0 (compatible; hacker-news-digest/1.0)',
} = {}) {
  return async function extract(url) {
    try {
      const article = await extractImpl(
        url,
        {},
        { headers: { 'user-agent': userAgent }, signal: AbortSignal.timeout(timeoutMs) },
      );
      if (!article || !article.content) return null;
      const text = truncate(htmlToText(article.content), maxChars);
      if (!text) return null;
      return { text, siteName: article.source || null };
    } catch {
      return null;
    }
  };
}
