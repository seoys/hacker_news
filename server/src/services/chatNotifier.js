import { formatDigest } from './digestFormat.js';

export function createChatNotifier({ webhookUrl, fetchImpl = fetch, now = () => new Date() }) {
  if (!webhookUrl) throw new Error('webhookUrl is required');

  return {
    async sendDigest(items) {
      const messages = formatDigest(items ?? [], now());
      if (messages.length === 0) return { sent: 0, messages: 0 };

      for (const text of messages) {
        const body = 'payload=' + encodeURIComponent(JSON.stringify({ text }));
        const res = await fetchImpl(webhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body,
        });
        if (!res.ok) {
          throw new Error(`Synology Chat webhook HTTP ${res.status}`);
        }
        let payload = null;
        try {
          payload = await res.json();
        } catch {
          payload = null;
        }
        if (payload && payload.success === false) {
          const code = payload.error?.code ?? '?';
          throw new Error(`Synology Chat webhook returned success:false (code ${code})`);
        }
      }

      return { sent: items.length, messages: messages.length };
    },
  };
}
