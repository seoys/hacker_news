import Anthropic from '@anthropic-ai/sdk';

// The SDK resolves credentials and base URL from the environment:
//   ANTHROPIC_AUTH_TOKEN  → sent as `Authorization: Bearer <token>` (gateway auth)
//   ANTHROPIC_BASE_URL    → e.g. https://api.synterolink.com
// Both must be set in the process environment for this client to work.
//
// timeout: a slow/hung gateway call must fail fast so summarizerRouter can fall
// back. maxRetries 0: the summarizer wrapper already retries once.
export function createAnthropicClient() {
  return new Anthropic({
    timeout: Number(process.env.LLM_TIMEOUT_MS) || 45000,
    maxRetries: 0,
  });
}
