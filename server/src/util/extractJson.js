// Best-effort: pull the first JSON object out of a string. Handles ```json fences
// and surrounding prose. Returns the parsed object, or null if none is found.
// Used as a fallback when an LLM answers with text instead of a tool/function call.
export function extractJsonObject(str) {
  if (typeof str !== 'string') return null;
  const fenced = str.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : str;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return null;
  try {
    const parsed = JSON.parse(body.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}
