// Block Party: the Bitcoin network on BUSY Bar.
//
// Front display (72x16), four views. The wheel or OK turns them:
//   BLOCK    the latest block's height, and how long ago it was found
//   FEES     what it costs to get into the next block, in 30 minutes and in an hour (sat/vB)
//   HALVING  blocks left until the next halving, and roughly when
//   PRICE    the price of one bitcoin, and how many sats one unit of your currency buys
// When a new block arrives, a block drops onto the display and the status light blinks orange.
// Back display (160x80): all of it at once.
//
// Data: the public mempool.space API.

import {
  BusyBarAppClient,
  appsSettingsGet,
  displayClear,
  displayDraw,
  type DisplayDrawParams,
} from "@busy-app/busy-lib";
import manifest from "./appmeta/manifest.json";

type Element = DisplayDrawParams["elements"][number];

const APP = manifest.id;
const client = new BusyBarAppClient({ addr: __BUSY_ADDR__ });

const API = "https://mempool.space/api";

const POLL_MS = 30_000;
const FEES_EVERY_S = 120;
const PRICE_EVERY_S = 600;
const BACKOFF_MS = [60_000, 120_000, 300_000];
const HALVING_INTERVAL = 210_000;
const BLOCK_S = 600;

const WHITE = "#FFFFFFFF";
const DIM = "#FFFFFF99";
const ORANGE = "#F7931AFF";
const ORANGE_DIM = "#F7931A80";

type View = "block" | "fees" | "halving" | "price";
const VIEWS: View[] = ["block", "fees", "halving", "price"];

const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "CHF", "AUD", "JPY"];

interface Settings {
  currency: string;
  alert: boolean;
}
const DEFAULTS: Settings = { currency: "USD", alert: true };

let settings: Settings = DEFAULTS;
let height = 0;
let blockTime = 0;
let txCount = 0;
let fees: { fast: number; half: number; hour: number } | null = null;
let price = 0;
let feesAt = 0;
let priceAt = 0;
let view = 0;
let stopped = false;
let failures = 0;
let celebrate = -1; // frame of the new-block animation, -1 when none
let blink = false;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let animTimer: ReturnType<typeof setTimeout> | undefined;
let shownIds: string[] = [];
let lastFrame = "";

const report = (err: unknown) =>
  console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);

// ---------- Settings ----------

async function loadSettings(): Promise<Settings> {
  try {
    const doc = await appsSettingsGet(client, { app_id: APP });
    const v = (doc.values ?? {}) as Record<string, unknown>;
    const currency =
      typeof v["currency"] === "string" && CURRENCIES.indexOf(v["currency"] as string) >= 0
        ? (v["currency"] as string)
        : DEFAULTS.currency;
    const alert = typeof v["alert"] === "boolean" ? (v["alert"] as boolean) : DEFAULTS.alert;
    return { currency, alert };
  } catch (err) {
    report(err);
    return DEFAULTS;
  }
}

// ---------- Data ----------

async function getText(path: string): Promise<string> {
  const res = await fetch(API + path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return (await res.text()).trim();
}

async function getJson<T>(path: string): Promise<T> {
  return JSON.parse(await getText(path)) as T;
}

const nowS = () => Math.floor(Date.now() / 1000);

/** One round: the tip every time, fees and price when they are due. One request at a time. */
async function poll(): Promise<void> {
  let ok = true;
  try {
    const h = parseInt(await getText("/blocks/tip/height"), 10);
    if (isFinite(h) && h > 0 && h !== height) {
      const hash = await getText("/blocks/tip/hash");
      const block = await getJson<{ height?: number; timestamp?: number; tx_count?: number }>(`/block/${hash}`);
      const isNew = height > 0 && h > height;
      height = typeof block.height === "number" ? block.height : h;
      blockTime = typeof block.timestamp === "number" ? block.timestamp : nowS();
      txCount = typeof block.tx_count === "number" ? block.tx_count : 0;
      if (isNew) startCelebration();
    }
  } catch (err) {
    ok = false;
    report(err);
  }
  const t = nowS();
  if (t - feesAt >= FEES_EVERY_S) {
    try {
      const f = await getJson<{ fastestFee?: number; halfHourFee?: number; hourFee?: number }>("/v1/fees/recommended");
      if (typeof f.fastestFee === "number") {
        fees = { fast: f.fastestFee, half: f.halfHourFee ?? f.fastestFee, hour: f.hourFee ?? f.fastestFee };
        feesAt = t;
      }
    } catch (err) {
      ok = false;
      report(err);
    }
  }
  if (t - priceAt >= PRICE_EVERY_S) {
    try {
      const p = await getJson<Record<string, number>>("/v1/prices");
      const v = p[settings.currency];
      if (typeof v === "number" && v > 0) {
        price = v;
        priceAt = t;
      }
    } catch (err) {
      ok = false;
      report(err);
    }
  }
  failures = ok ? 0 : failures + 1;
  draw();
  schedule(ok ? POLL_MS : BACKOFF_MS[Math.min(failures - 1, BACKOFF_MS.length - 1)]!);
}

function schedule(ms: number) {
  if (stopped) return;
  if (pollTimer !== undefined) clearTimeout(pollTimer);
  pollTimer = setTimeout(() => {
    pollTimer = undefined;
    void poll().catch(report);
  }, ms);
}

// ---------- New block ----------

const DROP = [-6, -1, 4, 10].concat(new Array(30).fill(10)); // 4 falling frames, then about 12 s on screen

function startCelebration() {
  if (animTimer !== undefined) clearTimeout(animTimer);
  celebrate = 0;
  blink = settings.alert;
  step();
}

function step() {
  if (stopped) return;
  draw();
  blink = false;
  celebrate++;
  if (celebrate >= DROP.length) {
    celebrate = -1;
    animTimer = undefined;
    draw();
    return;
  }
  animTimer = setTimeout(step, celebrate < 4 ? 150 : 400);
}

// ---------- Text ----------

function grouped(n: number): string {
  const s = String(Math.round(n));
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ",";
    out += s[i];
  }
  return out;
}

function ago(t: number): string {
  const s = Math.max(0, nowS() - t);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)}h${m % 60 < 10 ? "0" : ""}${m % 60} ago`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function halving(): { left: number; when: string; height: number } {
  const next = (Math.floor(height / HALVING_INTERVAL) + 1) * HALVING_INTERVAL;
  const left = next - height;
  const d = new Date((nowS() + left * BLOCK_S) * 1000);
  return { left, when: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, height: next };
}

function priceText(): string {
  return price >= 100000 ? `${Math.round(price / 1000)}k` : grouped(price);
}

function satsPerUnit(): string {
  return price > 0 ? grouped(100_000_000 / price) : "--";
}

// ---------- Drawing ----------

function text(id: string, t: string, x: number, y: number, font: string, color: string, align = "top_left", display: "front" | "back" = "front"): Element {
  return { id, type: "text", text: t, x, y, font, color, align, display } as Element;
}

function box(id: string, x: number, y: number, w: number, h: number, color: string, display: "front" | "back" = "front"): Element {
  return { id, type: "rectangle", x, y, width: w, height: h, fill: "solid", fill_colors: [color], border_width: 0, display } as Element;
}

function frontElements(): Element[] {
  if (height === 0) return [text("msg", "Finding blocks", 36, 8, "small", DIM, "center")];

  if (celebrate >= 0) {
    const y = DROP[celebrate]!;
    const out: Element[] = [box("drop", 3, y, 6, 6, ORANGE), box("pile", 1, 16 - 1, 10, 1, ORANGE_DIM)];
    if (celebrate >= 3) {
      out.push(text("new1", "NEW BLOCK", 41, 4, "tiny", ORANGE, "center"));
      out.push(text("new2", grouped(height), 41, 11, "small", WHITE, "center"));
    }
    return out;
  }

  const which = VIEWS[view]!;
  if (which === "block") {
    return [
      box("cube", 0, 3, 3, 3, ORANGE),
      text("h", grouped(height), 5, 4, "small", WHITE, "mid_left"),
      text("ago", `${ago(blockTime)}`, 1, 12, "tiny", DIM, "mid_left"),
      text("tx", `${grouped(txCount)} tx`, 71, 12, "tiny", DIM, "mid_right"),
    ];
  }
  if (which === "fees") {
    if (!fees) return [text("msg", "Loading fees", 36, 8, "small", DIM, "center")];
    return [
      text("fee", String(fees.fast), 1, 8, "bold", ORANGE, "mid_left"),
      text("fee_u", "sat/vB", 1 + String(fees.fast).length * 7 + 2, 11, "tiny", DIM, "mid_left"),
      text("fee_hl", "30m", 52, 4, "tiny", DIM, "mid_right"),
      text("fee_h", String(fees.half), 71, 4, "small", WHITE, "mid_right"),
      text("fee_ol", "1h", 52, 12, "tiny", DIM, "mid_right"),
      text("fee_o", String(fees.hour), 71, 12, "small", WHITE, "mid_right"),
    ];
  }
  if (which === "halving") {
    const hv = halving();
    return [
      text("hv_n", grouped(hv.left), 1, 4, "small", WHITE, "mid_left"),
      text("hv_b", "blocks", 71, 4, "tiny", DIM, "mid_right"),
      text("hv_l", "halving", 1, 12, "tiny", DIM, "mid_left"),
      text("hv_w", `~${hv.when}`, 71, 12, "small", ORANGE, "mid_right"),
    ];
  }
  if (price <= 0) return [text("msg", "Loading price", 36, 8, "small", DIM, "center")];
  return [
    text("px", priceText(), 1, 4, "small", WHITE, "mid_left"),
    text("px_c", settings.currency, 71, 4, "tiny", DIM, "mid_right"),
    text("px_s", satsPerUnit(), 1, 12, "small", ORANGE, "mid_left"),
    text("px_l", `sats per ${settings.currency}`, 71, 12, "tiny", DIM, "mid_right"),
  ];
}

function backElements(): Element[] {
  const out: Element[] = [
    box("b_cube", 2, 3, 7, 7, ORANGE, "back"),
    text("b_t", "Block Party", 13, 2, "small", WHITE, "top_left", "back"),
  ];
  if (height === 0) {
    out.push(text("b_msg", "Finding blocks", 74, 40, "small", WHITE, "center", "back"));
    return out;
  }
  out.push(text("b_h", grouped(height), 2, 15, "large", WHITE, "top_left", "back"));
  out.push(text("b_tx", `${grouped(txCount)} tx`, 146, 25, "small", WHITE, "top_right", "back"));
  out.push(text("b_ago", `${ago(blockTime)}`, 146, 15, "small", WHITE, "top_right", "back"));
  if (fees) {
    out.push(text("b_fee", `Fees ${fees.fast} / ${fees.half} / ${fees.hour} sat/vB`, 2, 38, "small", WHITE, "top_left", "back"));
  }
  const hv = halving();
  out.push(text("b_hv", `Halving ~${hv.when}, ${grouped(hv.left)} left`, 2, 51, "small", WHITE, "top_left", "back"));
  if (price > 0) {
    out.push(text("b_px", `${grouped(price)} ${settings.currency}  ${satsPerUnit()} sats/${settings.currency}`, 2, 64, "small", WHITE, "top_left", "back"));
  }
  return out;
}

function draw(): void {
  if (stopped) return;
  const elements = frontElements().concat(backElements());
  const key = JSON.stringify(elements);
  if (key === lastFrame && !blink) return;
  lastFrame = key;
  const ids = elements.map((e) => e.id);
  const gone = shownIds.filter((id) => ids.indexOf(id) === -1);
  shownIds = ids;
  const params: DisplayDrawParams = { application_name: APP, priority: 50, elements };
  if (blink) params.led_notification_color = ORANGE;
  void (async () => {
    if (gone.length > 0) await displayClear(client, { application_name: APP, element_ids: gone });
    await displayDraw(client, params);
  })().catch(report);
}

// ---------- Lifecycle ----------

let minuteTimer: ReturnType<typeof setInterval> | undefined;

function main(): void {
  void (async () => {
    settings = await loadSettings();
    draw();
    await poll();
  })().catch(report);

  // "3 min ago" moves once a minute.
  minuteTimer = setInterval(draw, 60_000);

  const unbind = listen("input", (event) => {
    if (stopped) return;
    if (event.key === "encoder") {
      view = (view + (event.delta > 0 ? 1 : VIEWS.length - 1)) % VIEWS.length;
      draw();
      return;
    }
    if (event.action !== "short") return;
    if (event.key === "ok" || event.key === "start") {
      view = (view + 1) % VIEWS.length;
      draw();
      return;
    }
    if (event.key === "back") {
      stopped = true;
      if (pollTimer !== undefined) clearTimeout(pollTimer);
      if (animTimer !== undefined) clearTimeout(animTimer);
      if (minuteTimer !== undefined) clearInterval(minuteTimer);
      setTimeout(unbind, 0);
    }
  });
}

main();
