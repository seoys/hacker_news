import Anthropic from '@anthropic-ai/sdk';

// The SDK resolves credentials and base URL from the environment:
//   ANTHROPIC_AUTH_TOKEN  → sent as `Authorization: Bearer <token>` (gateway auth)
//   ANTHROPIC_BASE_URL    → e.g. https://api.synterolink.com
// Both must be set in the process environment for this client to work.
export function createAnthropicClient() {
  return new Anthropic();
}
