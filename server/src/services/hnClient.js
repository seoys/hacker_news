const DEFAULT_BASE = 'https://hacker-news.firebaseio.com/v0';

// HN story-list sources. `top` = front-page ranked (community-filtered),
// `new` = raw chronological firehose, `best` = highest-scoring recent.
const SOURCE_PATHS = {
  top: '/topstories.json',
  new: '/newstories.json',
  best: '/beststories.json',
};

export function createHnClient({
  baseUrl = DEFAULT_BASE,
  timeoutMs = 10000,
  source = 'top',
  fetchImpl = fetch,
} = {}) {
  const listPath = SOURCE_PATHS[source] || SOURCE_PATHS.top;

  async function attempt(path, { expectArray = false } = {}) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${baseUrl}${path}`, { signal: ac.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (expectArray && !Array.isArray(body)) {
        throw new Error('did not return an array');
      }
      return body;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getJson(path, opts) {
    try {
      return await attempt(path, opts);
    } catch (first) {
      try {
        return await attempt(path, opts);
      } catch (second) {
        throw new Error(`HN ${path} failed after retry: ${second.message}`, { cause: second });
      }
    }
  }

  return {
    async fetchStoryIds() {
      return getJson(listPath, { expectArray: true });
    },
    async fetchItem(id) {
      return getJson(`/item/${id}.json`);
    },
  };
}
