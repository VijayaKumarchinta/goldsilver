// Telegram update router. One flat command map, a deduplicated update log, and
// replies sent straight from the handler — there is no second layer to keep in
// sync. Six commands: /start, /price, /settings, /alert, /stop, /help.

import type { Env } from "../env.js";
import { latestSnapshot, saveSnapshot } from "../market/store.js";
import { enqueue } from "../queue/jobs.js";
import { dispatchPending } from "../queue/dispatch.js";
import { nextSendLabel } from "../config.js";
import { holidaysFor } from "../market/store.js";
import { formatIstClock } from "../time.js";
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
  upsertChat,
  upsertSubscription,
  type Subscription,
} from "./store.js";
import { normalizeMetals, type MetalName } from "../metals.js";

const CADENCES = ["daily", "hourly", "alerts_only"];

const CADENCE_LABEL: Record<string, string> = {
  daily: "Twice a day",
  hourly: "Hourly",
  alerts_only: "Alerts only",
};

/** What the cadence means in practice, so a user can predict the next message. */
const CADENCE_DETAIL: Record<string, string> = {
  daily: "09:00 and 23:00 IST, skipped on market holidays",
  hourly: "on the hour, 08:00–22:00 IST while the market is open",
  alerts_only: "a 1% move in an hour, plus your price targets",
};

const WELCOME_CADENCE: Record<string, string> = {
  daily: "You'll get gold and silver prices in INR twice a day.",
  hourly: "You'll get gold and silver prices in INR every hour while the market is open.",
  alerts_only: "You'll only hear from me when a 1% move or your price target fires.",
};

const ALERT_USAGE =
  "Use: /alert gold above 155000 per10g · or silver below 120 perg. The level needs an explicit unit: perg or per10g.";

/** An old row may still hold the pre-rename ids. */
function normalizeCadence(cadence: string): string {
  if (cadence === "open_close") return "daily";
  if (cadence === "10m") return "hourly";
  return cadence;
}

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

function inr(value: number): string {
  return value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function cadenceLines(cadence: string): string[] {
  const id = normalizeCadence(cadence);
  return [
    `Frequency: ${CADENCE_LABEL[id] ?? id}`,
    `When: ${CADENCE_DETAIL[id] ?? id}`,
  ];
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

function settingsKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "💰 Gold", callback_data: "toggle_gold" },
        { text: "🥈 Silver", callback_data: "toggle_silver" },
      ],
      [
        { text: "Twice a day", callback_data: "set_cadence_daily" },
        { text: "Hourly", callback_data: "set_cadence_hourly" },
        { text: "Alerts only", callback_data: "set_cadence_alerts_only" },
      ],
      [{ text: "Back 🔙", callback_data: "back" }],
    ],
  };
}

/**
 * User-initiated prices go through the job ledger, the same as scheduled ones,
 * so they are logged and retried. The slot key is bucketed by the minute: a
 * double-clicked /price collapses into one job instead of two sends.
 */
async function sendPriceViaLedger(
  env: Env,
  chatId: number,
  metals: string[],
  cadence: string,
  slotKey: string,
): Promise<"queued" | "duplicate" | "no_price"> {
  const snapshot = await latestSnapshot(env, new Date());
  if (!snapshot) return "no_price";
  const snapshotId = await saveSnapshot(env, snapshot, "user_request");
  const queued = await enqueue(env, {
    chatId,
    snapshotId,
    kind: "user_request",
    slotKey,
    payload: { metals, cadence },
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
      await upsertSubscription(env, id, ["gold", "silver"], "daily", 0);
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
  if (isGroup && command === "/settings") {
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
        // First contact: both metals, twice a day.
        await upsertSubscription(env, chatId, ["gold", "silver"], "daily");
        sub = await getSubscription(env, chatId);
      } else if (!sub.enabled) {
        // /stop disables the subscription without deleting it. Re-enabling it
        // here is what makes "send /start anytime to rejoin" true.
        await upsertSubscription(
          env,
          chatId,
          sub.metals.length ? sub.metals : ["gold", "silver"],
          normalizeCadence(sub.cadence),
          1,
        );
        sub = await getSubscription(env, chatId);
      }
      const metals: MetalName[] = sub?.metals?.length ? sub.metals : ["gold", "silver"];
      const cadence = normalizeCadence(sub?.cadence ?? "daily");
      const note = wasBlocked
        ? "\n\nYou had been unsubscribed automatically because delivery failed. You are subscribed again now."
        : "";
      await reply((await welcomeText(env, metals, cadence)) + note, mainKeyboard());
      return;
    }
    case "/price": {
      const minute = Math.floor(Date.now() / 60_000);
      const sub = await getSubscription(env, chatId);
      const cadence = normalizeCadence(sub?.cadence ?? "daily");
      const outcome = await sendPriceViaLedger(
        env,
        chatId,
        sub?.metals ?? ["gold", "silver"],
        cadence,
        `user_request:${chatId}:${minute}`,
      );
            if (outcome === "no_price") {
        await reply("No price data yet. The feed updates once a minute — please try again shortly.");
      } else if (outcome === "duplicate") {
        await reply("Already sending the latest price — one moment.");
      }
      return;
    }
    case "/settings": {
      await reply(await settingsText(env, chatId), settingsKeyboard());
      return;
    }
    case "/alert": {
      if (text.split(/\s+/).length <= 1) {
        await reply(await alertListText(env, chatId), alertListKeyboard(env, chatId));
        return;
      }
      const parsed = parseAlertArgs(text);
      if (parsed.error) {
        await reply(parsed.error);
        return;
      }
            await saveTarget(env, chatId, parsed.symbol, parsed.direction, parsed.levelPerGram);
      const label = parsed.symbol === "XAU" ? "Gold" : "Silver";
      await reply(
        [
          `🎯 ${label} ${parsed.direction} ₹${inr(parsed.levelPerGram * 10)} /10g`,
          `(₹${inr(parsed.levelPerGram)} /g).`,
          "You will get one message when it is reached; the alert then stops.",
        ].join("\n"),
      );
      return;
    }
        case "/stop": {
      // A stopped chat must stop receiving: both flags are cleared, so a
      // leftover enabled subscription cannot keep queueing jobs.
      await setChatStatus(env, chatId, "left");
      await upsertSubscription(env, chatId, ["gold", "silver"], "daily", 0);
      await reply("👋 You have been unsubscribed. Send /start anytime to rejoin.");
      return;
    }
    case "/help": {
      await reply(helpText(), mainKeyboard());
      return;
    }
    default:
      await reply("Unknown command. Send /help to see what I can do.");
  }
}

async function alertListText(env: Env, chatId: number): Promise<string> {
  const targets = await listTargets(env, chatId);
  if (targets.length === 0) return `No price alerts yet. ${ALERT_USAGE}`;
  const lines = targets.map((target) => {
    const label = target.symbol === "XAU" ? "Gold" : "Silver";
    const state = target.armed === 1 ? "armed" : "done";
    return `#${target.id} ${label} ${target.direction} ₹${inr(target.level_inr_per_gram * 10)} /10g · ${state}`;
  });
  return ["📋 Your price alerts", "", ...lines].join("\n");
}

async function alertListKeyboard(env: Env, chatId: number) {
  const targets = await listTargets(env, chatId);
  if (targets.length === 0) return undefined;
  return {
    inline_keyboard: targets.map((target) => [
      { text: `Remove #${target.id}`, callback_data: `alert_remove_${target.id}` },
    ]),
  };
}

async function handleCallback(env: Env, callback: Record<string, any>): Promise<void> {
  const chatId: number | undefined = callback.message?.chat?.id;
  const data: string = callback.data ?? "";
  if (!chatId) return;

  const reply = (body: string, keyboard?: unknown) =>
    sendMessage(env, chatId, body, { markdown: false, keyboard });

  if (data === "price") {
    const minute = Math.floor(Date.now() / 60_000);
    const sub = await getSubscription(env, chatId);
    const cadence = normalizeCadence(sub?.cadence ?? "daily");
    const outcome = await sendPriceViaLedger(
      env,
      chatId,
      sub?.metals ?? ["gold", "silver"],
      cadence,
      `user_request:${chatId}:${minute}`,
    );
        if (outcome === "no_price") await reply("No price data yet. The feed updates once a minute — please try again shortly.");
    if (outcome === "duplicate") await reply("Already sending the latest price — one moment.");
  } else if (data === "settings") {
    await reply(await settingsText(env, chatId), settingsKeyboard());
  } else if (data === "help") {
    await reply(helpText(), mainKeyboard());
  } else if (data === "back") {
    await reply("Main menu.", mainKeyboard());
  } else if (data.startsWith("toggle_")) {
    await applyToggle(env, chatId, [data.slice(7) as MetalName], null);
    await reply(await settingsText(env, chatId), settingsKeyboard());
  } else if (data.startsWith("set_cadence_")) {
    const cadence = data.slice("set_cadence_".length);
    if (CADENCES.includes(cadence)) await applyToggle(env, chatId, null, cadence);
    await reply(await settingsText(env, chatId), settingsKeyboard());
    } else if (data.startsWith("alert_remove_")) {
    const id = Number(data.slice("alert_remove_".length));
    if (Number.isInteger(id) && id > 0) {
      const removed = await removeTarget(env, chatId, id);
      await reply(removed ? `✅ Alert #${id} removed.` : `No alert #${id} in your list.`);
    }
  }

  if (typeof callback.id === "string") await answerCallback(env, callback.id, "Updated");
}

async function metalsOf(env: Env, chatId: number): Promise<MetalName[]> {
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
    normalizeMetals(metals),
    cadence ?? normalizeCadence(sub?.cadence ?? "daily"),
    sub?.enabled ?? 1,
  );
}

async function settingsText(env: Env, chatId: number): Promise<string> {
  const sub: Subscription | null = await getSubscription(env, chatId);
  const metals = sub?.metals?.length ? sub.metals.join(", ") : "none";
  const cadence = normalizeCadence(sub?.cadence ?? "daily");
  return [
    "⚙️ Your settings",
    "",
    `Metals: ${metals}`,
    ...cadenceLines(cadence),
    "",
    "Alerts: a 1% move in an hour, plus your price targets",
    "",
    "Change with the buttons below.",
  ].join("\n");
}

async function welcomeText(env: Env, metals: MetalName[], cadence: string): Promise<string> {
  const id = normalizeCadence(cadence);
  const snapshot = await latestSnapshot(env);
  const now = new Date();
  const next = nextSendLabel(id, now, { holidays: holidaysFor(env) });

  const lines = ["👋 Welcome", WELCOME_CADENCE[id] ?? WELCOME_CADENCE.daily, ""];
  if (snapshot) {
    for (const metal of metals) {
      const entry = snapshot.metals[metal === "gold" ? "XAU" : "XAG"];
      if (!entry) continue;
      const label =
        metal === "gold" ? "🥇 Gold".padEnd(9) : "🥈 Silver".padEnd(9);
      lines.push(`${label}₹${inr(entry.inr_per_10g)} /10g`);
    }
    if (metals.length > 0) lines.push("");
    lines.push(`${formatIstClock(now)} · spot converted to INR`);
    if (metals.length > 0) lines.push("");
  }
  if (next) lines.push(`Next update: ${next}`, "");
  lines.push(
    "Change this any time: /settings · Stop: /stop",
    "Prices are international spot converted to INR, not MCX or jeweller rates.",
  );
  return lines.join("\n");
}

function helpText(): string {
  return [
    "📖 Commands",
    "",
    "/start · subscribe, with the current price",
    "/price · current gold and silver prices",
    "/settings · metals and frequency (buttons)",
    "/alert · set a price target, or list and remove them",
    "/stop · unsubscribe",
    "/help · this list",
  ].join("\n");
}
