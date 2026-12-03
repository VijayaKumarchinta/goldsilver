// Metal preferences shared by the bot, the queue and the message formatter.
// An empty or invalid selection falls back to both metals: the bot's "none"
// state is /stop, not a subscription with nothing to send.

export type MetalName = "gold" | "silver";

export const ALL_METALS: readonly MetalName[] = ["gold", "silver"];

export function normalizeMetals(value: unknown): MetalName[] {
  const requested = Array.isArray(value) ? value : [];
  const metals = ALL_METALS.filter((metal) => requested.includes(metal));
  return metals.length > 0 ? [...metals] : [...ALL_METALS];
}
