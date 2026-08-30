---
name: algovault-verdicts
description: "Choose the right AlgoVault tool for a trading question — get_trade_call for one asset, scan_trade_calls for the whole market, get_market_regime before any directional entry, scan_funding_arb for delta-neutral carry. Call search_knowledge first to confirm parameter shapes."
---

# AlgoVault verdicts — which tool, and when

AlgoVault returns a composite verdict. It does not place orders. You decide execution.

## Confirm the parameter shape before the first call

Call `mcp__algovault__search_knowledge` first. It returns the live parameter
shapes, response fields and integration patterns for every tool below. Guessing
an argument name costs a failed call; one lookup does not.

Use `mcp__algovault__chat_knowledge` instead when you want a synthesized answer
with citations rather than ranked snippets.

## Pick the tool by the question

| The user is asking | Call |
|---|---|
| "Should I buy X?" — one named asset | `get_trade_call` |
| "What looks good right now?" — no asset named | `scan_trade_calls` |
| "Is this a good time to trade at all?" | `get_market_regime` |
| "Where is the funding carry?" — delta-neutral | `scan_funding_arb` |
| "How accurate has this been?" | `get_track_record` |

`get_trade_signal` is a back-compat alias of `get_trade_call`. Prefer
`get_trade_call` in new work.

## Sequence that answers most questions well

1. `get_market_regime` — a RANGING or VOLATILE regime is a reason to size down
   or stand aside, whatever the call says.
2. `get_trade_call` for the named asset, or `scan_trade_calls` when the user
   named none.
3. `get_track_record` when the user asks how the calls have performed. Quote it
   from the response; never state a win rate from memory.

## Rules

- A HOLD is an answer. Report it. Do not re-ask with different parameters until
  you get a directional call.
- Report the confidence and the regime alongside every verdict. A BUY in a
  VOLATILE regime is not the same claim as a BUY in a trending one.
- Never present a verdict as advice to execute. AlgoVault supplies the thesis;
  the user decides the trade.
- Quote numbers only from the tool response you just received.
