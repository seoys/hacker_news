import { truncate } from '../util/html.js';

function fmtKst(now) {
  const d = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
  );
}

function hostOf(url) {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function itemBlock(item, index) {
  const lines = [`**${index}. ${item.titleKo}**`];
  if (item.url) {
    lines.push(`원문: <${item.url}|${hostOf(item.url)}> · <${item.hnUrl}|💬 HN>`);
  } else {
    lines.push(`원문: <${item.hnUrl}|💬 HN (외부 링크 없음)>`);
  }
  const note = item.extractOk === false ? ' (제목 기반 추정 요약)' : '';
  lines.push(`${item.summaryKo}${note}`);
  return lines.join('\n');
}

export function formatDigest(items, now = new Date(), { maxChars = 3500 } = {}) {
  if (!items || items.length === 0) return [];

  const header = `📰 **Hacker News 신규 ${items.length}건** · ${fmtKst(now)}`;
  const messages = [];
  let current = header;

  items.forEach((item, i) => {
    // Hard-cap each block so one oversize item can never produce a message
    // Synology rejects (which would wedge delivery on every later run).
    const block = truncate(itemBlock(item, i + 1), maxChars - 2);
    const candidate = `${current}\n\n${block}`;
    if (candidate.length > maxChars && current !== header) {
      // Overflow between blocks: close this message, start a fresh one.
      messages.push(truncate(current, maxChars - 1));
      current = block;
    } else {
      // Fits — or `current` is still just the header, in which case we append
      // the (already length-capped) block rather than emit a header-only message.
      current = candidate;
    }
  });

  if (current !== header) messages.push(truncate(current, maxChars - 1));
  return messages;
}
