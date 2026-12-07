/**
 * AI judge for rule-less takes: one closed yes/no football question, grounded with web search.
 * Ported from monad/cre/shared/ai.ts (there it ran inside a CRE node; here it is plain fetch).
 *
 * In production every reporter operator runs their own judge (their own key, maybe their own
 * provider), and the resolver only proposes an answer once `quorum` of them agree.
 */
export type AiProvider = "gemini" | "anthropic";
export type Verdict = "YES" | "NO" | "VOID" | "PENDING";

export type QuestionContext = {
  question: string;
  closedAt: string; // ISO time the question closed
  match?: string; // official match evidence (rules.evidence)
};

export function prompt(ctx: QuestionContext): string {
  return [
    ctx.match
      ? "You settle prediction questions for a football app. The official match data below is the source of truth: answer from it. Search the web only if it can't settle the question."
      : "You settle prediction questions for a football app. Search the web for the facts, then answer.",
    "",
    `Question: ${ctx.question}`,
    `The question closed at: ${ctx.closedAt}`,
    ctx.match ? `Official match data:\n${ctx.match}` : "",
    "",
    "Reply with exactly one word:",
    "YES - the event clearly happened.",
    "NO - it clearly did not happen.",
    "PENDING - it is still too early to know (e.g. the match hasn't finished).",
    "VOID - the question is ambiguous, unanswerable, or the event was called off.",
    "If reliable sources disagree, reply VOID. Do not add any other text.",
  ].join("\n");
}

/** Pull the one-word verdict out of free text; anything else counts as PENDING (retry later). */
export function parseVerdict(text: string): Verdict {
  const word = text.trim().toUpperCase().match(/\b(YES|NO|VOID|PENDING)\b/g);
  return word && word.length > 0 ? (word[word.length - 1] as Verdict) : "PENDING";
}

async function askAnthropic(apiKey: string, model: string, ctx: QuestionContext): Promise<Verdict> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "server-side-fallback-2026-07-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: 16000,
      output_config: { effort: "low" },
      fallbacks: "default",
      tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 4 }],
      messages: [{ role: "user", content: prompt(ctx) }],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`anthropic returned ${res.status}`);
  const msg = (await res.json()) as { stop_reason?: string; content?: { type: string; text?: string }[] };
  if (msg.stop_reason === "refusal" || msg.stop_reason === "pause_turn") return "PENDING";
  const texts = (msg.content ?? []).filter((b) => b.type === "text" && b.text).map((b) => b.text!);
  return parseVerdict(texts[texts.length - 1] ?? "");
}

async function askGemini(apiKey: string, model: string, ctx: QuestionContext): Promise<Verdict> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt(ctx) }] }],
      tools: [{ google_search: {} }],
      generationConfig: { temperature: 0 },
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`gemini returned ${res.status}`);
  const out = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  return parseVerdict((out.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join(" "));
}

export type Judge = { provider: AiProvider; model: string; apiKey: string };

export const askVerdict = (judge: Judge, ctx: QuestionContext): Promise<Verdict> =>
  judge.provider === "anthropic" ? askAnthropic(judge.apiKey, judge.model, ctx) : askGemini(judge.apiKey, judge.model, ctx);
