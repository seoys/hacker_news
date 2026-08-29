import { formatDigest } from './digestFormat.js';

// Slack incoming webhook: POST raw JSON `{ "text": "..." }` with
// Content-Type application/json. Success = HTTP 200 (body is the literal
// string "ok"); failure = 4xx with an error string body
// (e.g. "invalid_payload", "no_text", "channel_not_found", "no_service").
export function createChatNotifier({ webhookUrl, fetchImpl = fetch, now = () => new Date() }) {
  if (!webhookUrl) throw new Error('webhookUrl is required');

  return {
    async sendDigest(items) {
      const messages = formatDigest(items ?? [], now());
      if (messages.length === 0) return { sent: 0, messages: 0 };

      for (const text of messages) {
        const res = await fetchImpl(webhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text }),
        });
        if (!res.ok) {
          const detail = await res.text().catch(() => '');
          throw new Error(
            `Slack webhook HTTP ${res.status}${detail ? ` (${detail.trim()})` : ''}`,
          );
        }
      }

      return { sent: items.length, messages: messages.length };
    },
  };
}
