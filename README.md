# Pump.fun 6H Paper Sprint — Capital-Preservation Qualifier

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/gateof21th/kairn-pump-dec14/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/gateof21th/kairn-pump-dec14/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)

Entry for the make.fun bounty
[Pump.fun 6H Paper Sprint (Dec 14)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2).

## Strategy

`main.ts` (Node 22, no dependencies) speaks `agent-fun/replay/v2`:
hello/batch/done NDJSON in, one reply per batch out, orders inside.

Dev-window grading (`grade-local` on the kit's `src-calib` sample) showed
every flow-momentum variant bleeding after the ~1.25%/side curve fees —
loose momentum books lost 4.3 SOL of the 10 SOL paper capital, the most
selective still lost 0.35 SOL. So the shipped book preserves capital:

- It round-trips **0.011 SOL probes** on the deepest quiet curves
  (real reserves ≥ 20 SOL, near-zero net flow), holding ~240 slots each.
- That banks the guardrail (≥ 0.01 SOL round trip on ≥ 20 coins,
  drawdown ≤ 50%) at minimum fee cost: dev net PnL **−0.011 SOL**,
  24 round trips, max drawdown 0.17%, guardrails met, two executions
  byte-identical.
- The momentum signal (broad accelerating net inflow, stop/trailing/
  take-profit exits) remains in the code, gated behind a threshold the
  dev data rejected, ready to re-arm if a future window rewards it.

Deterministic throughout: integer lamport math, explicit sort keys,
no clock, no randomness, one buy attempt per curve per 600 slots.
