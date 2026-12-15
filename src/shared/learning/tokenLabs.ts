import { z } from "zod";

export const tokenGranularities = ["character", "word", "subword"] as const;
const granularitySchema = z.enum(tokenGranularities);
export type TokenGranularity = z.infer<typeof granularitySchema>;

export const maxLabTextLength = 48;
const sampleText = z.string().refine(value => {
  const length = Array.from(value).length;
  return value.trim().length > 0 && length <= maxLabTextLength;
});
const vocabulary = z.array(sampleText).min(1).max(128)
  .refine(entries => new Set(entries).size === entries.length);

const tokenizationSchema = z.object({
  type: z.literal("tokenization-lab"),
  mode: z.literal("explore"),
  samples: z.array(sampleText).min(1).max(4).refine(samples => new Set(samples).size === samples.length),
  vocabularies: z.object({
    character: vocabulary.refine(entries => entries.every(entry => Array.from(entry).length === 1)),
    word: vocabulary,
    subword: vocabulary,
  }),
});

export const temperatureRange = { min: 0.1, max: 2, step: 0.05 };
export const topPRange = { min: 0.05, max: 1, step: 0.01 };
const samplingSchema = z.object({
  type: z.literal("sampling-lab"),
  mode: z.literal("explore"),
  candidates: z.array(z.object({
    label: z.string().max(32).refine(label => label.trim().length > 0),
    logit: z.number().min(-50).max(50),
  })).min(2).max(12).refine(entries => new Set(entries.map(entry => entry.label)).size === entries.length),
});

export const tokenLabSchema = z.discriminatedUnion("type", [tokenizationSchema, samplingSchema]);
export type TokenLab = z.infer<typeof tokenLabSchema>;
type TokenizationLab = z.infer<typeof tokenizationSchema>;
type SamplingLab = z.infer<typeof samplingSchema>;
type TokenizationSettings = [TokenGranularity, string];
type SamplingSettings = [temperature: number, topK: number, topP: number];

export function isTokenLab(interaction: { type: string } | undefined): interaction is TokenLab {
  return interaction?.type === "tokenization-lab" || interaction?.type === "sampling-lab";
}

export function initialTokenLabAnswer(lab: TokenizationLab): TokenizationSettings;
export function initialTokenLabAnswer(lab: SamplingLab): SamplingSettings;
export function initialTokenLabAnswer(lab: TokenLab): TokenizationSettings | SamplingSettings;
export function initialTokenLabAnswer(lab: TokenLab): TokenizationSettings | SamplingSettings {
  return lab.type === "tokenization-lab" ? ["character", lab.samples[0]] : [1, lab.candidates.length, 1];
}

export function labTokenizationSettings(answer: unknown) {
  return z.tuple([granularitySchema, sampleText]).safeParse(answer);
}

export function labSamplingSettings(answer: unknown, count: number) {
  return z.tuple([
    z.number().min(temperatureRange.min).max(temperatureRange.max),
    z.number().int().min(1).max(count),
    z.number().min(topPRange.min).max(topPRange.max),
  ]).safeParse(answer);
}

export function tokenLabWasExplored(lab: TokenLab, answer: unknown) {
  const settings = lab.type === "tokenization-lab"
    ? labTokenizationSettings(answer)
    : labSamplingSettings(answer, lab.candidates.length);
  const initial = initialTokenLabAnswer(lab);
  return settings.success && settings.data.some((value, index) => value !== initial[index]);
}

export function tokenizeForLab(text: string, vocabulary: readonly string[]) {
  const entries = vocabulary.map((token, index) => ({ token, id: index + 1 }))
    .sort((left, right) => right.token.length - left.token.length);
  const tokens: { text: string; id: number }[] = [];
  for (let remaining = text; remaining.length > 0;) {
    const match = entries.find(entry => remaining.startsWith(entry.token));
    const piece = match?.token ?? String.fromCodePoint(remaining.codePointAt(0)!);
    tokens.push({ text: piece, id: match?.id ?? 0 });
    remaining = remaining.slice(piece.length);
  }
  return tokens;
}

export function samplingDistribution(candidates: SamplingLab["candidates"], [temperature, topK, topP]: SamplingSettings) {
  const ranked = [...candidates].sort((left, right) => right.logit - left.logit);
  const weights = ranked.map(candidate => Math.exp((candidate.logit - ranked[0].logit) / temperature));
  const total = weights.reduce((sum, value) => sum + value, 0);
  const topKTotal = weights.slice(0, topK).reduce((sum, value) => sum + value, 0);
  let retainedWeight = 0;
  return ranked.map((candidate, index) => {
    // Compare prefix mass before adding this token. Allow a tiny margin at the threshold
    // so a floating-point roundoff does not keep one extra token.
    const retained = index < topK && (index === 0 || topP === 1 || retainedWeight / topKTotal < topP - 1e-14);
    if (retained) retainedWeight += weights[index];
    return { ...candidate, probability: weights[index] / total, retained, weight: weights[index] };
  }).map(({ weight, ...candidate }) => ({
    ...candidate,
    finalProbability: candidate.retained ? weight / retainedWeight : 0,
  }));
}
