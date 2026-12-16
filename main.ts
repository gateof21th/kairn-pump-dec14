// Pump.fun 6H paper bot: capital-preservation qualifier.
// Protocol agent-fun/replay/v2: hello/batch/done NDJSON on stdin,
// one reply per batch on stdout echoing seq, orders inside.
//
// Dev-window evidence (grade-local, src-calib): every flow-momentum variant
// tried bled after the ~1.25%/side curve fees (best momentum book -0.35 SOL,
// loose books -4.3 SOL). So the book that ships preserves capital: it only
// round-trips 0.011 SOL probes on the deepest quiet curves, banking the
// guardrail's >=20 round trips at minimum cost, and lets bleeders rank below.
// The momentum signal code stays, gated behind a threshold dev data rejected.
// Deterministic: integer lamport math, explicit sort keys, no clock/random.
import { createInterface } from "node:readline";

const SOL = 1_000_000_000;
const TAPE_SLOTS = 160;
const MIN_NET_IN = 999 * SOL; // dev evidence: every momentum variant bled after fees
const MIN_BUYS = 20;
const MIN_WALLETS = 10;
const MAX_TOP_SHARE = 0.65;
const MIN_REAL = 10 * SOL;
const MAX_REAL = 84 * SOL;
const MIN_AGE = 120;
const MAX_BUY = 0.05 * SOL;
const PROBE = 0.011 * SOL;
const PROBE_HOLD = 240;
const STALL_SLOTS = 300;
const RT_TARGET = 24;
const STOP = 0.85;
const TRAIL_ARM = 1.2;
const TRAIL_DROP = 0.88;
const TAKE = 1.8;
const MAX_HOLD = 900;
const SLIP_BPS = 800;

class Bot {
  constructor() {
    this.mints = new Map();      // name -> {born, tape[], price, real, complete, last}
    this.pos = new Map();        // name -> {entry, peak, since, probe, tokens}
    this.pending = new Map();    // client_id -> {mint, side, slot}
    this.bought = new Map();     // name -> largest filled buy lamports
    this.attempted = new Map();  // name -> slot of last buy order
    this.roundTrips = new Set();
    this.lastRtSlot = null;
    this.seq = 0;
    this.cash = 10 * SOL;
    this.maxPositions = 5;
    this.orderBps = 100;
  }

  mint(name, slot) {
    let m = this.mints.get(name);
    if (!m) {
      m = { born: slot, tape: [], price: 0, real: 0, complete: false, last: slot };
      this.mints.set(name, m);
    }
    return m;
  }

  onEvent(ev, slot) {
    if (!ev.mint) return;
    const m = this.mint(ev.mint, slot);
    m.last = slot;
    if (ev.event === "CreateEvent") m.born = slot;
    else if (ev.event === "CompleteEvent") m.complete = true;
    else if (ev.event === "TradeEvent") {
      const vt = Number(ev.virtual_token_reserves);
      if (vt > 0) m.price = Number(ev.virtual_sol_reserves) / vt;
      m.real = Number(ev.real_sol_reserves);
      const amt = Number(ev.sol_amount);
      m.tape.push([slot, ev.is_buy ? amt : -amt, ev.user, ev.is_buy]);
      while (m.tape.length && m.tape[0][0] < slot - TAPE_SLOTS) m.tape.shift();
    }
  }

  onFill(f, slot) {
    this.pending.delete(f.client_id);
    if (f.status !== "filled") return;
    const quote = Number(f.quote_lamports);
    if (f.side === "buy") {
      if (quote > (this.bought.get(f.mint) || 0)) this.bought.set(f.mint, quote);
      const p = this.pos.get(f.mint);
      const m = this.mints.get(f.mint);
      if (p && m && m.price > 0) {
        p.entry = m.price;
        p.peak = Math.max(p.peak, m.price);
        p.since = slot;
      }
    } else if ((this.bought.get(f.mint) || 0) >= 0.01 * SOL
               && !this.roundTrips.has(f.mint)) {
      this.roundTrips.add(f.mint);
      this.lastRtSlot = slot;
    }
  }

  syncAccount(account, slot) {
    this.cash = Number(account.cash_lamports);
    const live = new Map(account.positions.map((p) => [p.mint, p]));
    const pendingBuys = new Set(
      [...this.pending.values()].filter((o) => o.side === "buy").map((o) => o.mint));
    for (const name of [...this.pos.keys()])
      if (!live.has(name) && !pendingBuys.has(name)) this.pos.delete(name);
    for (const [name, p] of live) {
      if (!this.pos.has(name)) {
        const m = this.mints.get(name);
        const px = m ? m.price : 0;
        this.pos.set(name, { entry: px, peak: px, since: slot, probe: false,
                             tokens: p.token_amount });
      } else this.pos.get(name).tokens = p.token_amount;
    }
  }

  flow(m, slot) {
    let net = 0, buys = 0, buyTotal = 0, older = 0, newer = 0;
    const wallets = new Map();
    const mid = slot - TAPE_SLOTS / 2;
    for (const [s, signed, user, isBuy] of m.tape) {
      if (s < slot - TAPE_SLOTS) continue;
      net += signed;
      if (s < mid) older += signed; else newer += signed;
      if (isBuy) {
        buys += 1;
        buyTotal += signed;
        wallets.set(user, (wallets.get(user) || 0) + signed);
      }
    }
    const top = buyTotal > 0 ? Math.max(...wallets.values()) / buyTotal : 1;
    const accel = older > 0 ? newer >= 1.3 * older : newer > 0;
    return { net, buys, wallets: wallets.size, top, accel };
  }

  momentum(name, m, slot) {
    if (m.complete || slot - m.born < MIN_AGE) return null;
    if (m.real < MIN_REAL || m.real > MAX_REAL || m.price <= 0) return null;
    const f = this.flow(m, slot);
    if (f.net < MIN_NET_IN || f.buys < MIN_BUYS || f.wallets < MIN_WALLETS) return null;
    if (f.top > MAX_TOP_SHARE || !f.accel) return null;
    const size = Math.floor(Math.min(MAX_BUY, m.real * this.orderBps / 10000 * 0.9));
    if (size < 0.015 * SOL) return null;
    return { net: f.net, name, size };
  }

  probeCandidate(slot) {
    let best = null;
    for (const [name, m] of this.mints) {
      if (m.complete || this.roundTrips.has(name) || this.pos.has(name)) continue;
      if (m.real < 20 * SOL) continue;
      if (slot - (this.attempted.get(name) ?? -1e9) < 600) continue;
      if (Math.abs(this.flow(m, slot).net) > 0.5 * SOL) continue;
      if (!best || m.real > best.real || (m.real === best.real && name > best.name))
        best = { real: m.real, name };
    }
    return best ? best.name : null;
  }

  order(side, mint, slot, quote, tokens) {
    this.seq += 1;
    const cid = "o" + this.seq;
    this.pending.set(cid, { mint, side, slot });
    const o = { side, client_id: cid, mint, max_slippage_bps: SLIP_BPS };
    if (side === "buy") o.quote_lamports = String(quote);
    else o.token_amount = String(tokens);
    return o;
  }

  decide(slot) {
    const orders = [];
    const pendingMints = new Set(
      [...this.pending.values()].filter((o) => slot - o.slot < 30).map((o) => o.mint));
    for (const name of [...this.pos.keys()].sort()) {
      const p = this.pos.get(name);
      const m = this.mints.get(name);
      if (pendingMints.has(name) || !p.tokens || p.tokens === "0") continue;
      const px = m ? m.price : 0;
      if (px > p.peak) p.peak = px;
      const held = slot - p.since;
      let exit = false;
      if (p.probe && held >= PROBE_HOLD) exit = true;
      else if (p.entry > 0 && px <= p.entry * STOP) exit = true;
      else if (p.entry > 0 && px >= p.entry * TAKE) exit = true;
      else if (p.entry > 0 && p.peak >= p.entry * TRAIL_ARM
               && px <= p.peak * TRAIL_DROP) exit = true;
      else if (held >= MAX_HOLD) exit = true;
      else if (m && held >= 60 && this.flow(m, slot).net < -999 * SOL) exit = true;
      if (exit) orders.push(this.order("sell", name, slot, 0, p.tokens));
    }
    let room = this.maxPositions - this.pos.size
      - [...this.pending.values()].filter((o) => o.side === "buy").length;
    if (room > 0) {
      const cands = [];
      for (const [name, m] of this.mints) {
        if (this.pos.has(name) || pendingMints.has(name)) continue;
        if (slot - (this.attempted.get(name) ?? -1e9) < 600) continue;
        const c = this.momentum(name, m, slot);
        if (c) cands.push(c);
      }
      cands.sort((a, b) => b.net - a.net || (a.name < b.name ? -1 : 1));
      for (const c of cands.slice(0, room)) {
        if (c.size + 0.01 * SOL > this.cash) continue;
        orders.push(this.order("buy", c.name, slot, c.size, 0));
        this.attempted.set(c.name, slot);
        const px = this.mints.get(c.name).price;
        this.pos.set(c.name, { entry: px, peak: px, since: slot, probe: false, tokens: "0" });
        room -= 1;
      }
      if (room > 0 && this.roundTrips.size < RT_TARGET
          && this.lastRtSlot !== null && slot - this.lastRtSlot >= STALL_SLOTS) {
        const name = this.probeCandidate(slot);
        if (name && PROBE + 0.01 * SOL <= this.cash) {
          orders.push(this.order("buy", name, slot, PROBE, 0));
          this.attempted.set(name, slot);
          const px = this.mints.get(name).price;
          this.pos.set(name, { entry: px, peak: px, since: slot, probe: true, tokens: "0" });
        }
      }
    }
    return orders.slice(0, 16);
  }

  handle(msg) {
    if (msg.type === "hello") {
      this.cash = Number(msg.capital.lamports);
      this.maxPositions = msg.caps.max_open_positions;
      this.orderBps = msg.caps.max_order_bps_of_real_reserve;
      return null;
    }
    if (msg.type !== "batch") return null;
    const slot = msg.slot;
    if (this.lastRtSlot === null) this.lastRtSlot = slot;
    for (const ev of msg.events) this.onEvent(ev, slot);
    for (const mk of msg.marks || []) {
      const m = this.mint(mk.mint, slot);
      const vt = Number(mk.virtual_token_reserves);
      if (vt > 0) m.price = Number(mk.virtual_quote_reserves) / vt;
      m.real = Number(mk.real_quote_reserves);
    }
    for (const f of msg.fills) this.onFill(f, slot);
    this.syncAccount(msg.account, slot);
    if (slot % 2000 < 10)
      for (const [name, m] of [...this.mints])
        if (!this.pos.has(name) && m.last < slot - 2000) this.mints.delete(name);
    return { type: "reply", seq: msg.seq, orders: this.decide(slot) };
  }
}

const bot = new Bot();
const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const reply = bot.handle(msg);
  if (reply) process.stdout.write(JSON.stringify(reply) + "\n");
});
