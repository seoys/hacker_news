const DEFAULT_BASE = 'https://hacker-news.firebaseio.com/v0';

export function createHnClient({
  baseUrl = DEFAULT_BASE,
  timeoutMs = 10000,
  fetchImpl = fetch,
} = {}) {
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
    async fetchNewestIds() {
      return getJson('/newstories.json', { expectArray: true });
    },
    async fetchItem(id) {
      return getJson(`/item/${id}.json`);
    },
  };
}
