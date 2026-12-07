// Telegram update router. One flat command map, a deduplicated update log, and
// replies sent straight from the handler — there is no second layer to keep in
// sync, which is what made the Python callbacks unreachable.

import type { Env } from "../env.js";
import { calculate, parseQuantityArgs } from "../market/calc.js";
import { latestSnapshot, saveSnapshot } from "../market/store.js";
import { enqueue } from "../queue/jobs.js";
import { dispatchPending } from "../queue/dispatch.js";
import { istParts } from "../time.js";
import {
  listTargets,
  removeTarget,
  saveTarget,
  type TargetDirection,
  type TargetSymbol,
} from "../market/targets.js";
import { answerCallback, isChatAdmin, sendMessage } from "../telegram/api.js";
import {
  getChatStatus,
  getSubscription,
  reactivate,
  setChatStatus,
  setThreshold,
  upsertChat,
  upsertSubscription,
  type Subscription,
} from "./store.js";
import {
  daySummary,
  latestPrice,
  metalLabel,
  rangeChange,
  yesterdayIso,
  type MetalName,
} from "./qa.js";

const CADENCES = ["10m", "hourly", "open_close", "alerts_only"];

const CADENCE_LABEL: Record<string, string> = {
  "10m": "every 10 minutes",
  hourly: "every hour",
  open_close: "at market open and close",
  alerts_only: "only on significant moves",
};

/** What the cadence means in practice, so a user can predict the next message. */
const CADENCE_DETAIL: Record<string, string> = {
  "10m": "about every 10 minutes while the market is open, and only when the price has changed",
  hourly: "about once an hour while the market is open",
  open_close: "once when the market opens and once when it closes",
  alerts_only: "only when a price move is unusual",
};

const SETTINGS_USAGE = "Usage: /settings [gold|silver] [10m|hourly|open_close|alerts_only]";
const SUBSCRIBE_USAGE = "Usage: /subscribe [gold|silver] [10m|hourly|open_close|alerts_only]";
/**
 * Strict argument parse. Unknown tokens are rejected instead of silently
 * ignored: a typo used to be absorbed into a settings write, which made a
 * misconfiguration indistinguishable from success.
 */
function parseSettingsArgs(text: string): {
  metals: MetalName[];
  cadence: string | null;
  error: string | null;
} {
  const args = text.split(/\s+/).slice(1).map((a) => a.toLowerCase()).filter(Boolean);
  const metals: MetalName[] = [];
  let cadence: string | null = null;
  for (const arg of args) {
    if (arg === "gold" || arg === "silver") {
      if (!metals.includes(arg)) metals.push(arg);
    } else if (CADENCES.includes(arg)) {
      cadence = arg;
    } else {
      return { metals, cadence, error: arg };
    }
  }
  return { metals, cadence, error: null };
}

const ALERT_USAGE = "Use: /alert gold above 155000 per10g  (or silver below 120 perg). The level needs an explicit unit: perg or per10g.";

/** Normalises "1,55,000", "Rs 155000", "155000/-" to 155000. */
function parseLevel(raw: string): number | null {
  const cleaned = raw.replace(/[₹,\s]/gi, "").replace(/^rs/i, "").replace(/\/?-?$/, "");
  const value = Number(cleaned);
  return Number.isFinite(value) && value > 0 ? value : null;
}

interface AlertArgs {
  symbol: TargetSymbol;
  direction: TargetDirection;
  /** Always stored per gram; a per10g input is divided by ten. */
  levelPerGram: number;
  error: string | null;
}

function parseAlertArgs(text: string): AlertArgs {
  const args = text.split(/\s+/).slice(1).filter(Boolean);
  const fail = (error: string): AlertArgs => ({ symbol: "XAU", direction: "above", levelPerGram: 0, error });

  if (args.length < 4) return fail(ALERT_USAGE);
  const [metalRaw, directionRaw, levelRaw, unitRaw] = args;

  const metal = metalRaw.toLowerCase();
  const symbol: TargetSymbol | null =
    metal === "gold" || metal === "xau" ? "XAU" : metal === "silver" || metal === "xag" ? "XAG" : null;
  if (!symbol) return fail(`Unknown metal "${metalRaw}". ${ALERT_USAGE}`);

  const directionWord = directionRaw.toLowerCase();
  const direction: TargetDirection | null =
    directionWord === "above" || directionWord === "over" || directionWord === "crosses-above"
      ? "above"
      : directionWord === "below" || directionWord === "under"
        ? "below"
        : null;
  if (!direction) return fail(`Unknown direction "${directionRaw}". ${ALERT_USAGE}`);

  const level = parseLevel(levelRaw);
  if (level === null) return fail(`Could not read the level "${levelRaw}". ${ALERT_USAGE}`);

  // The unit is required: "155000" alone is ambiguous between per gram and
  // per 10 g, which differ by a factor of ten.
  const unit = unitRaw.toLowerCase().replace(/\s/g, "");
  const perGram = ["perg", "g", "gram", "grams", "/g"].includes(unit);
  const per10g = ["per10g", "10g", "per10gram", "per10grams", "/10g"].includes(unit);
  if (!perGram && !per10g) {
    return fail(`Please state the unit: "${unitRaw}" is not one. ${ALERT_USAGE}`);
  }

  return {
    symbol,
    direction,
    levelPerGram: per10g ? level / 10 : level,
    error: null,
  };
}

function thresholdText(sub: Subscription | null): string {
  if (!sub || sub.threshold_pct === null) {
    return "Your threshold: the global default (any price change).";
  }
  return `Your threshold: ${sub.threshold_pct}% change before a scheduled update is sent.`;
}

/** `/settings threshold 2` or `/settings threshold off`. */
function parseThresholdArgs(text: string): { value: number | null | undefined } {
  const args = text.split(/\s+/).slice(1).filter(Boolean).map((a) => a.toLowerCase());
  if (args[0] !== "threshold") return { value: undefined };
  if (args.length < 2) return { value: undefined };
  const raw = args[1].replace("%", "");
  if (raw === "off" || raw === "default" || raw === "none") return { value: null };
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 50) return { value: undefined };
  return { value: parsed };
}

/** The line that explains when messages actually arrive. */
function cadenceLines(cadence: string): string[] {
  return [
    `Frequency: ${CADENCE_LABEL[cadence] ?? cadence}`,
    `When: ${CADENCE_DETAIL[cadence] ?? cadence}`,
  ];
}

function money(value: number): string {
  return value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function mainKeyboard() {
  return {
    inline_keyboard: [
      [{ text: "📊 Current price", callback_data: "price" }],
      [{ text: "⚙️ Settings", callback_data: "settings" }],
      [{ text: "📖 Help", callback_data: "help" }],
    ],
  };
}

/**
 * User-initiated prices go through the job ledger, the same as scheduled ones,
 * so they are logged, retried and rate-limited. The slot key is bucketed by the
 * minute: a double-clicked /price collapses into one job instead of two sends.
 */
async function sendPriceViaLedger(
  env: Env,
  chatId: number,
  metals: string[],
  slotKey: string,
): Promise<"queued" | "duplicate" | "no_price"> {
  // Build the snapshot from the live quote at request time and store it, so a
  // user asking "/price" never receives the last scheduled snapshot (which can
  // be minutes old, or from before the market closed).
  const snapshot = await latestSnapshot(env, new Date());
  if (!snapshot) return "no_price";
  const snapshotId = await saveSnapshot(env, snapshot, "user_request");
  const queued = await enqueue(env, {
    chatId,
    snapshotId,
    kind: "user_request",
    slotKey,
    payload: { metals },
    now: new Date(),
  });
  if (!queued) return "duplicate";
  // Deliver immediately so "/price" still means "right now"; the sweep is
  // idempotent and would send this job on the next cron tick anyway.
  try {
    await dispatchPending(env);
  } catch {
    // The job stays pending and the next cron tick delivers it.
  }
  return "queued";
}

/** Registering the update id makes a Telegram retry a no-op. */
async function firstDelivery(env: Env, updateId: number): Promise<boolean> {
  const result = await env.DB.prepare(
    "INSERT INTO telegram_updates (update_id, seen_at) VALUES (?, ?) ON CONFLICT (update_id) DO NOTHING",
  )
    .bind(updateId, new Date().toISOString())
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function handleUpdate(env: Env, update: Record<string, any>): Promise<void> {
  const updateId = update.update_id;
  if (typeof updateId === "number" && !(await firstDelivery(env, updateId))) return;

  if (update.my_chat_member) {
    const id = update.my_chat_member.chat?.id;
    const status = update.my_chat_member.new_chat_member?.status;
    if (id && (status === "left" || status === "kicked")) {
      await setChatStatus(env, id, "left");
      await upsertSubscription(env, id, ["gold", "silver"], "hourly", null, 0);
    }
    return;
  }

  if (update.callback_query) {
    await handleCallback(env, update.callback_query);
    return;
  }

  const message = update.message;
  if (!message?.chat?.id) return;

  const chatId: number = message.chat.id;
  const text: string = (message.text ?? "").trim();
  const username: string | null = message.from?.username ?? null;
  const language: string = message.from?.language_code ?? "en";

  await upsertChat(env, chatId, message.chat.type ?? "private", username, language);

  if (!text.startsWith("/")) return;

  const command = text.split(/\s+/)[0].split("@")[0].toLowerCase();
  const reply = (body: string, keyboard?: unknown) =>
    sendMessage(env, chatId, body, { markdown: false, keyboard });

  // A group's subscription is shared, so changing it is an admin action. A
  // lookup that fails counts as "not an admin": shared settings must not change
  // because Telegram could not be asked.
  const chatType: string = message.chat.type ?? "private";
  const isGroup = chatType === "group" || chatType === "supergroup";
  if (isGroup && (command === "/settings" || command === "/subscribe")) {
    const senderId = message.from?.id;
    const allowed =
      typeof senderId === "number" ? await isChatAdmin(env, chatId, senderId) : false;
    if (allowed !== true) {
      await reply("Only a group administrator can change this group's settings.");
      return;
    }
  }

  switch (command) {
    case "/start": {
      // The queue disables a subscription when delivery fails permanently. Say
      // so rather than silently re-enabling and pretending nothing happened.
      const wasBlocked = (await getChatStatus(env, chatId)) === "blocked";
      await reactivate(env, chatId);
      let sub = await getSubscription(env, chatId);
      if (!sub) {
        // First contact: default to both metals, hourly.
        await upsertSubscription(env, chatId, ["gold", "silver"], "hourly");
        sub = await getSubscription(env, chatId);
      } else if (!sub.enabled) {
        // /stop disables the subscription without deleting it. Re-enabling it
        // here is what makes "send /start anytime to rejoin" true; without
        // this, a returning user is welcomed and then never receives anything.
        await upsertSubscription(
          env,
          chatId,
          sub.metals.length ? sub.metals : ["gold", "silver"],
          sub.cadence,
          sub.alert_z,
          1,
        );
        sub = await getSubscription(env, chatId);
      }
      // Describe the subscription that is actually active now, not a
      // generic "gold and silver", so a returning user sees the truth.
      const metals: MetalName[] = sub?.metals?.length ? (sub.metals as MetalName[]) : ["gold", "silver"];
      const cadence = sub?.cadence ?? "hourly";
      const note = wasBlocked
        ? "\n\nYou had been unsubscribed automatically because delivery failed. You are subscribed again now."
        : "";
      await reply(
        welcomeText(metals, CADENCE_LABEL[cadence] ?? cadence) + note,
        mainKeyboard(),
      );
      // A new subscriber used to wait up to an hour for the first message and
      // had no confirmation the bot worked. Send one price through the ledger,
      // once per IST day per chat so repeated /start does not spam.
      const ist = istParts(new Date());
      const day = `${ist.year}-${String(ist.month).padStart(2, "0")}-${String(ist.day).padStart(2, "0")}`;
      await sendPriceViaLedger(env, chatId, metals, `first_price:${chatId}:${day}`);
      return;
    }
    case "/subscribe": {
      const parsed = parseSettingsArgs(text);
      if (parsed.error) {
        await reply(`${SUBSCRIBE_USAGE}\n\n"${parsed.error}" is not a metal or a frequency.`);
        return;
      }
      const existing = await getSubscription(env, chatId);
      const metals = parsed.metals.length > 0
        ? parsed.metals
        : (existing?.metals as MetalName[] | undefined) ?? ["gold", "silver"];
      const chosenCadence = parsed.cadence ?? existing?.cadence ?? "hourly";
      await upsertSubscription(env, chatId, metals, chosenCadence);
      await reply(
        [
          "Subscription updated.",
          "",
          `Metals: ${metals.join(", ")}`,
          ...cadenceLines(chosenCadence),
          "",
          "Use /settings to change it, or /stop to unsubscribe.",
        ].join("\n"),
      );
      return;
    }
    case "/price": {
      const minute = Math.floor(Date.now() / 60_000);
      const outcome = await sendPriceViaLedger(
        env,
        chatId,
        await metalsOf(env, chatId),
        `user_request:${chatId}:${minute}`,
      );
      if (outcome === "no_price") {
        await reply("No price data yet. The feed updates once a minute, please try again shortly.");
      } else if (outcome === "duplicate") {
        // A second tap in the same minute: the first request is already sending.
        await reply("Already sending the latest price — one moment.");
      }
      return;
    }
    case "/settings": {
      const threshold = parseThresholdArgs(text);
      if (threshold.value !== undefined) {
        await setThreshold(env, chatId, threshold.value);
        const updated = await getSubscription(env, chatId);
        await reply(thresholdText(updated));
        return;
      }
      const parsed = parseSettingsArgs(text);
      if (parsed.error) {
        await reply(`${SETTINGS_USAGE}\n\n"${parsed.error}" is not a metal or a frequency.`);
        return;
      }
      // No arguments means "show my settings", not "reset them".
      if (parsed.metals.length === 0 && !parsed.cadence) {
        await reply(await settingsText(env, chatId), settingsKeyboard());
        return;
      }
      const existing = await getSubscription(env, chatId);
      const metals = parsed.metals.length > 0
        ? parsed.metals
        : (existing?.metals as MetalName[] | undefined) ?? ["gold", "silver"];
      const cadence = parsed.cadence ?? existing?.cadence ?? "hourly";
      // alert_z is preserved untouched: alerts are not configurable here yet.
      await upsertSubscription(env, chatId, metals, cadence, existing?.alert_z ?? null);
      await reply(await settingsText(env, chatId), mainKeyboard());
      return;
    }
    case "/ask": {
      const question = text.slice(4).trim();
      if (!question) {
        await reply("Ask a question after /ask, for example: /ask gold price today");
        return;
      }
      if (!askAllowed(chatId, Date.now())) {
        await reply("Please wait a moment before asking again.");
        return;
      }
      await sendMessage(env, chatId, await answerQuestion(env, question), { markdown: false });
      return;
    }
    case "/ratio": {
      const snapshot = await latestSnapshot(env);
      const gold = snapshot?.metals.XAU?.inr_per_gram;
      const silver = snapshot?.metals.XAG?.inr_per_gram;
      if (typeof gold !== "number" || typeof silver !== "number" || silver <= 0) {
        await reply("No price data yet, so the gold/silver ratio cannot be computed.");
        return;
      }
      const ratio = gold / silver;
      await reply(
        [
          `Gold/silver ratio: ${ratio.toFixed(2)}`,
          "",
          `Gold: Rs ${money(gold)} per gram`,
          `Silver: Rs ${money(silver)} per gram`,
          "",
          "How many grams of silver one gram of gold buys, at these quotes.",
        ].join("\n"),
      );
      return;
    }
    case "/calc": {
      const parsed = parseQuantityArgs(text.split(/\s+/).slice(1));
      if (parsed.error) {
        await reply(parsed.error);
        return;
      }
      const snapshot = await latestSnapshot(env);
      const pricePerGram = snapshot?.metals.XAU?.inr_per_gram;
      if (typeof pricePerGram !== "number") {
        await reply("No gold price available yet, so the calculator has nothing to work from.");
        return;
      }
      const gstPct = Number(env.GST_PERCENT ?? "0");
      const result = calculate({
        pricePerGram,
        quantity: parsed.quantity,
        unit: parsed.unit,
        purity: parsed.purity,
        gstPct: Number.isFinite(gstPct) ? gstPct : 0,
      });
      await reply(
        [
          `Value of ${parsed.quantity}${parsed.unit} of ${parsed.purity} gold`,
          "",
          `Weight: ${result.grams} g`,
          `Metal: Rs ${money(result.metalInr)}`,
          `GST (${Number.isFinite(gstPct) ? gstPct : 0}%): Rs ${money(result.gstInr)}`,
          `Total: Rs ${money(result.totalInr)}`,
          "",
          `Based on the quoted fine-gold price of Rs ${money(pricePerGram)} per gram.`,
          "Making charges and local premiums are not included.",
        ].join("\n"),
      );
      return;
    }
    case "/alert": {
      const parsed = parseAlertArgs(text);
      if (parsed.error) {
        await reply(parsed.error);
        return;
      }
      await saveTarget(env, chatId, parsed.symbol, parsed.direction, parsed.levelPerGram);
      const label = parsed.symbol === "XAU" ? "Gold" : "Silver";
      await reply(
        [
          `Alert set: ${label} ${parsed.direction} Rs ${money(parsed.levelPerGram)} per gram`,
          `(Rs ${money(parsed.levelPerGram * 10)} per 10 g).`,
          "You will get one message when it is reached; the alert then stops.",
        ].join("\n"),
      );
      return;
    }
    case "/list": {
      const targets = await listTargets(env, chatId);
      if (targets.length === 0) {
        await reply(`No price alerts yet. ${ALERT_USAGE}`);
        return;
      }
      const lines = targets.map((target) => {
        const label = target.symbol === "XAU" ? "Gold" : "Silver";
        const state = target.armed === 1 ? "armed" : `fired ${target.triggered_at ?? ""}`.trim();
        return `#${target.id} ${label} ${target.direction} Rs ${money(target.level_inr_per_gram)}/g - ${state}`;
      });
      await reply(["Your price alerts", "", ...lines, "", "Remove one with /remove <id>"].join("\n"));
      return;
    }
    case "/remove": {
      const id = Number(text.split(/\s+/)[1]);
      if (!Number.isInteger(id) || id <= 0) {
        await reply("Use: /remove <id>, where the id comes from /list.");
        return;
      }
      const removed = await removeTarget(env, chatId, id);
      await reply(removed ? `Alert #${id} removed.` : `No alert #${id} in your list. /list shows your alerts.`);
      return;
    }
    case "/stop": {
      // A stopped chat must stop receiving: both flags are cleared, so a
      // leftover enabled subscription cannot keep queueing jobs.
      await setChatStatus(env, chatId, "left");
      await upsertSubscription(env, chatId, ["gold", "silver"], "hourly", null, 0);
      await reply("You have been unsubscribed. Send /start anytime to rejoin.");
      return;
    }
    case "/help": {
      await reply(helpText(language), mainKeyboard());
      return;
    }
    default:
      await reply("Unknown command. Send /help to see what I can do.");
  }
}

async function handleCallback(env: Env, callback: Record<string, any>): Promise<void> {
  const chatId: number | undefined = callback.message?.chat?.id;
  const data: string = callback.data ?? "";
  if (!chatId) return;

  const reply = (body: string, keyboard?: unknown) =>
    sendMessage(env, chatId, body, { markdown: false, keyboard });

  if (data === "price") {
    const minute = Math.floor(Date.now() / 60_000);
    const outcome = await sendPriceViaLedger(
      env,
      chatId,
      await metalsOf(env, chatId),
      `user_request:${chatId}:${minute}`,
    );
    if (outcome === "no_price") await reply("No price data yet.");
    if (outcome === "duplicate") await reply("Already sending the latest price — one moment.");
  } else if (data === "settings") {
    await reply(await settingsText(env, chatId), settingsKeyboard());
  } else if (data === "help") {
    await reply(helpText("en"), mainKeyboard());
  } else if (data === "back") {
    await reply("Main menu.", mainKeyboard());
  } else if (data.startsWith("metal_") || data === "done") {
    const metals = data === "done" ? null : [data.slice(6) as MetalName];
    await applyToggle(env, chatId, metals, null);
    await reply(`Selected: ${(await metalsOf(env, chatId)).join(", ")}`, mainKeyboard());
  } else if (data.startsWith("cadence_")) {
    await applyToggle(env, chatId, null, data.slice(8));
    await reply(await settingsText(env, chatId), mainKeyboard());
  } else if (data.startsWith("toggle_")) {
    await applyToggle(env, chatId, [data.slice(7) as MetalName], null);
    await reply(await settingsText(env, chatId), settingsKeyboard());
  } else if (data.startsWith("set_cadence_")) {
    await applyToggle(env, chatId, null, data.slice(12));
    await reply(await settingsText(env, chatId), settingsKeyboard());
  }

  if (typeof callback.id === "string") await answerCallback(env, callback.id, "Updated");
}

async function metalsOf(env: Env, chatId: number): Promise<string[]> {
  const sub = await getSubscription(env, chatId);
  return sub?.metals ?? ["gold", "silver"];
}

/** Toggle a metal, set a cadence, or both — one write. */
async function applyToggle(
  env: Env,
  chatId: number,
  toggled: MetalName[] | null,
  cadence: string | null,
): Promise<void> {
  const sub = await getSubscription(env, chatId);
  const metals = sub?.metals ?? ["gold", "silver"];
  if (toggled) {
    for (const metal of toggled) {
      const index = metals.indexOf(metal);
      if (index >= 0) metals.splice(index, 1);
      else metals.push(metal);
    }
  }
  await upsertSubscription(
    env,
    chatId,
    metals,
    cadence ?? sub?.cadence ?? "hourly",
    sub?.alert_z ?? null,
  );
}

async function settingsText(env: Env, chatId: number): Promise<string> {
  const sub: Subscription | null = await getSubscription(env, chatId);
  const metals = sub?.metals?.length ? sub.metals.join(", ") : "none";
  const cadence = sub?.cadence ?? "hourly";
  return [
    "Your settings",
    "",
    `Metals: ${metals}`,
    ...cadenceLines(cadence),
    "Alerts: not available yet (price targets are still being built).",
    "",
    "Change with /settings gold or /settings 10m|hourly|open_close.",
  ].join("\n");
}

function settingsKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "💰 Gold", callback_data: "toggle_gold" },
        { text: "🥈 Silver", callback_data: "toggle_silver" },
      ],
      [
        { text: "10 min", callback_data: "set_cadence_10m" },
        { text: "Hourly", callback_data: "set_cadence_hourly" },
        { text: "Open/Close", callback_data: "set_cadence_open_close" },
      ],
      [{ text: "Back 🔙", callback_data: "back" }],
    ],
  };
}

function welcomeText(metals: MetalName[], cadence: string): string {
  const list = metals.join(" and ");
  return [
    "📊 GoldSilver Bot",
    "",
    "Welcome. You will receive " + list + " prices in INR, " + cadence + ".",
    "Prices are global spot converted to INR — not MCX futures or jeweller rates.",
    "",
    "Commands:",
    "/price — current prices right now",
    "/subscribe [gold|silver] [frequency] — change what you receive",
    "/settings — see or change your metals and frequency",
    "/help — all commands",
    "/stop — unsubscribe",
    "",
    "You are subscribed to: " + list,
  ].join("\n");
}

function helpText(language: string): string {
  if (language !== "en") {
    return "Use /start to begin, /subscribe to set up, /price for current rates, /stop to unsubscribe.";
  }
  return [
    "📖 Commands",
    "",
    "/start - start the bot and set up a subscription",
    "/subscribe [gold|silver] [10m|hourly|open_close|alerts_only] - choose what you receive",
    "/price - current gold and silver prices",
    "/settings [gold|silver] [10m|hourly|open_close|alerts_only] - change preferences (no arguments shows the current ones)",
    "/ask <question> - e.g. /ask gold price today, /ask silver change, /ask gold yesterday",
    "/ratio - the gold/silver ratio at current prices",
    "/calc 10g 22k - value a weight of gold (g, 10g, kg, tola, oz; 24k, 22k, 18k)",
    "/alert gold above 155000 per10g - tell me when a level is reached (unit required: perg or per10g)",
    "/list - your price alerts",
    "/remove <id> - delete one price alert",
    "/settings threshold 2 - only send scheduled updates when the price moved 2% (off restores the default)",
    "/stop - unsubscribe",
    "/help - this list",
    "",
    "Prices are INR per gram and per 10g, from global spot markets.",
  ].join("\n");
}

// Best-effort per-isolate throttle for /ask. It is not durable state: a
// durable limiter needs the schema change planned for alerts, and a weak
// in-memory bound is better than pretending there is a daily cap.
const ASK_WINDOW_MS = 60_000;
const ASK_LIMIT = 10;
const askHits = new Map<number, number[]>();

function askAllowed(chatId: number, now: number): boolean {
  const recent = (askHits.get(chatId) ?? []).filter((at) => now - at < ASK_WINDOW_MS);
  if (recent.length >= ASK_LIMIT) {
    askHits.set(chatId, recent);
    return false;
  }
  recent.push(now);
  askHits.set(chatId, recent);
  return true;
}

/** Keyword intent routing over the stored-price queries. */
async function answerQuestion(env: Env, question: string): Promise<string> {
  const q = question.toLowerCase();
  const mentionsGold = q.includes("gold");
  const mentionsSilver = q.includes("silver");
  const metals: MetalName[] = mentionsGold && !mentionsSilver
    ? ["gold"]
    : mentionsSilver && !mentionsGold
      ? ["silver"]
      : ["gold", "silver"];

  if (q.includes("vs") || q.includes("compare") || q.includes("ratio")) {
    const [gold, silver] = await Promise.all([
      latestPrice(env, "gold"),
      latestPrice(env, "silver"),
    ]);
    if (!gold || !silver || silver.perGram <= 0) return "I don't have both prices stored yet.";
    const ratio = gold.perGram / silver.perGram;
    return [
      "Gold vs silver",
      "",
      `Gold 24K: ₹${money(gold.perGram)}/g`,
      `Silver 999: ₹${money(silver.perGram)}/g`,
      "",
      `Ratio: ${ratio.toFixed(1)}:1 (one gram of gold buys ${ratio.toFixed(1)} grams of silver)`,
    ].join("\n");
  }

  if (q.includes("yesterday")) {
    const date = yesterdayIso();
    const parts = await Promise.all(metals.map((metal) => daySummary(env, metal, date)));
    const lines: string[] = [`Prices on ${date} (IST)`, ""];
    metals.forEach((metal, index) => {
      const summary = parts[index];
      if (!summary) {
        lines.push(`${metalLabel(metal)}: no data stored for that day`, "");
        return;
      }
      lines.push(
        metalLabel(metal),
        `  Open:  ₹${money(summary.open)}/g`,
        `  High:  ₹${money(summary.high)}/g`,
        `  Low:   ₹${money(summary.low)}/g`,
        `  Close: ₹${money(summary.close)}/g`,
        "",
      );
    });
    return lines.join("\n").trim();
  }

  const dateMatch = q.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (dateMatch) {
    const parts = await Promise.all(metals.map((metal) => daySummary(env, metal, dateMatch[1])));
    return parts.every((p) => p === null)
      ? `I have no stored prices for ${dateMatch[1]}.`
      : metals
          .map((metal, index) => {
            const summary = parts[index];
            return summary
              ? `${metalLabel(metal)} on ${dateMatch[1]}: open ₹${money(summary.open)}, high ₹${money(summary.high)}, low ₹${money(summary.low)}, close ₹${money(summary.close)} per gram`
              : `${metalLabel(metal)}: no data for ${dateMatch[1]}`;
          })
          .join("\n");
  }

  if (
    ["change", "moved", "gain", "loss", "up", "down", "how much", "increased", "decreased"].some(
      (word) => q.includes(word),
    )
  ) {
    const changes = await Promise.all(metals.map((metal) => rangeChange(env, metal, 24)));
    const lines = ["24-hour change (global spot, INR)", ""];
    let any = false;
    metals.forEach((metal, index) => {
      const change = changes[index];
      if (!change) return;
      any = true;
      const sign = change.percent >= 0 ? "+" : "";
      lines.push(
        `${metalLabel(metal)}: ₹${money(change.from)} → ₹${money(change.to)}/g (${sign}${change.percent.toFixed(2)}%)`,
      );
    });
    return any ? lines.join("\n") : "I need at least two stored readings in the last 24 hours to answer that.";
  }

  // Default: the latest reading, which is the most common question.
  const prices = await Promise.all(metals.map((metal) => latestPrice(env, metal)));
  if (prices.every((price) => price === null)) {
    return "I have no stored prices yet. The feed updates once a minute.";
  }
  const lines = ["Current prices (global spot, INR)", ""];
  metals.forEach((metal, index) => {
    const price = prices[index];
    if (!price) return;
    lines.push(
      `${metalLabel(metal)}: ₹${money(price.perGram)}/g  |  ₹${money(price.per10g)}/10g`,
    );
  });
  const reading = prices.find(Boolean)?.readingTime;
  if (reading) lines.push("", `Reading time: ${reading}`);
  return lines.join("\n");
}

