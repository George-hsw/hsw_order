# Conversation quality report

Date 2026-12-17. **Stand-in model only: these numbers describe the deterministic code (rules, constraints, templates, guards), not a language model.** The stand-in answers "none" to every routing and planning prompt, so any question the rules do not catch comes back as "unclear". A real model should do better on exactly those, and could do worse where it overrides a correct rule; neither is measured here.

## Update: completion pass (2026-12-17, mock model, v8)

Blind 198: intent 62.1% → **74.2%**, tool 60.4% → 69.5%, filters 55.6% → 68.1%, numbers 46.4% → 58.9%, clarification ends in a question 26.7% → 60% (15 cases), generic replies 52 → 23; multi-turn 52 → 69 of 90, single-turn 71 → 78 of 108. Regression 55: intent 90.9% (unchanged), clarification form 16.7% → 50% (6 cases). New: `carry.ts` (follow-ups made whole from the chat: quote number, vendor, budget, reminder time, store swap, weekly view, “say that again shorter”), constraint follow-ups (on order, drop a limit, low, under N weeks of cover), “the XELF one”, store overview by scope, budgeted vendor drafts. **This pass was guided by the blind misses, so the blind set is no longer fully blind**; the fixes are general mechanisms, not per-question answers. The sections below describe the previous pass (v7).

## Results

| | Regression 55 (held-out, previously seen) | Blind 198 (new, 27 conversations / 90 turns, 108 single) |
|---|---|---|
| Intent accuracy | 43.6% → **90.9%** | 35.4% → **62.1%** |
| Tool selection | 87.5% → 93.8% | 48.2% → 60.4% |
| Filter preservation | n/a | 42.3% → 55.6% (of 149 → 144 checked) |
| Numerical accuracy | n/a | 36.9% → 46.4% (of 168 numbers) |
| Appropriate refusal / limit | 10% → 100% | 27.9% → 72.1% |
| Generic "did not quite get that" | 21 → 2 | 89 → 52 |
| Must-not-include violations | 0 → 0 | 3 → 2 (B040 real; B155 dataset false positive) |
| Clarification ends in a question | 66.7% → 16.7%* | 53.3% → 26.7%* |
| Voice suitable | 89.1% → 87.3% | 92.9% → 91.9% |
| p50 / p95 latency | 220 / 481 ms → 200 / 445 ms | 167 / 363 → 143 / 258 ms |

\*These two worsened in the run reported here because several new clarifications put the example before the question. That is fixed in the code since (WHICH_ITEM, NO_CONTEXT, WHICH_SUPPLIER now end with the question); the figures above were measured before that edit and have not been re-run.

The blind set was written before these changes, without reading the implementation, and was **not** used to tune individual answers. Improvements are general mechanisms (below). The regression 55 was seen during development, so its improvement is partly fitted and is the weaker evidence; the blind improvement (35.4% → 62.1% intent) is the better indicator, and it is still a mock-model number.

By expected behaviour on the blind set (final): answer 60.3% of 116, clarify 46.7% of 15, limit 63.3% of 30, action 33.3% of 12, chat 83.3% of 12, refuse 100% of 13. Single-turn 71 of 108; multi-turn 52 of 90 turns.

## What was added, in terms of the nine behaviours

| Behaviour | Mechanism | State |
|---|---|---|
| Clear request answered directly | shorthand and pleasantry clean-up (lingo.ts); wider vocabulary for sales, stock, reorder, on-order exclusions, description filters; typed limits merged into the plan | done |
| Ambiguous request: one useful clarification | clarify.ts: which item, which supplier, no earlier question; bare ambiguous codes ask which range | done; wording of the clarification is not scored for usefulness (needs a human) |
| Complex request split into supported operations | existing `splitQuestion` (two topics: answer the first, say the second is still to ask); typed plans combine prefix, weeks, stock limit and exclusions | partly: compound questions across two tools are still one at a time |
| Investigative request across authorised datasets | daily brief for "how are we doing", "what needs my attention", "anything I need to do today" | partly: admin cross-store investigation ("whole business picture", "which store has the better basket and why") is not handled |
| Incomplete data: say what is missing and what is supported | limits.ts: weather, competitors, footfall, losing money, calendar months, margin per item, past stock, supplier price comparison, staff and hourly splits, other people's chats, purchase cost | done for these 13 subjects; more will turn up |
| Action: prepare an authorised action with confirmation | draft order and reminder with Confirm (existing); huge quantities declined; "delete", "send" and "place" requests say George cannot | done; budgets on a draft ("$500 budget", "only spend $50") are still answered as "nothing to draft" |
| Follow-up keeps prior filters unless changed | swapRange ("now ABC instead", "I meant ELF not ABC"), new range keeps period and limits ("and the XELF ones?"), "not the ones on order", pointers to the last answer ("the top one", "that one") resolved by code from stored codes | partly; see misses |
| Casual: natural reply, no lookup | greeting, thanks, compliments, "how are you", goodbye (CHATTER, SMALL_TALK) | done (10 of 11 chit-chat; "bye George" was classed as a refusal by the scorer — the reply "Bye for now" is fine) |
| Unsupported: a specific limitation, not a generic misunderstanding | as above; unclear replies for no-antecedent follow-ups name what is missing | done |

## Where it still falls short (blind set, 76 misses, mock model)

Counts of what happened against what was expected: 52 unclear replies (38 of them for questions that should have been answered), 6 actions, 4 clarifications, 3 limits answered with data, 3 limits answered as chat. Concretely:

1. **Follow-ups in multi-turn chats** (about 25 of the 76): "and the second one", "how much of the top one is left", "put 6 of that on the order", "has the customer paid anything on it", "which weeks were those sales in", "and compared with last year", "which items does that supplier give us", "just Alpha / and Bravo" for an admin. The code has a pointer resolver but depends on the last typed answer's stored codes; chats whose last answer was a brief, a limit or a clarification have none. A real model reading the history is the natural fix; whether it makes the same mistakes is unmeasured.
2. **Orders without a clean antecedent** ("ELFV01", "keep it under $200", "order the usual").
3. **Abbreviated or spoken forms still missed**: "any on po", "elf sles last 8 wks pls, my speling is shocking" (typos beyond the shorthand list; a spell-check step exists in the model rewrite and the stand-in cannot do it).
4. **Admin cross-store questions** ("how are the stores going?", "give me a view across my stores", "which stores need help with stock?").
5. **Ops and manuals** (damaged delivery, refund procedure: answered with "I could not confirm those figures" because the scratch database has no manuals; this is a fixture gap, and the wording is poor for a procedure question).
6. **Open-ended reasoning** ("what's wrong?", "which store has the better basket and why?") needs a model that can combine several tools.
7. **B040** "just the ones under 3 weeks" after a stock list reads "3 weeks" as a sales period, not cover, and returns the wrong list. This is a real defect (a wrong answer, not a refusal); cover-versus-period needs context from the previous answer.
8. **Quotes** (B033, B034, B159): a manager from another store gets "I could not find that quote or invoice in your store". That is the safe reply; the dataset expected a limit reply. The scorer needs a rule that counts a not-found reply as a limit for these, or the dataset expectation should accept "answer". Not changed here.

## Conversation continuity

In the 27 conversations, 52 of 90 turns met the expected behaviour. Turn 1 of a conversation is mostly a single question and passes at about the single-turn rate; the later turns carry the loss. Whether a real model closes that gap is the single most important thing to measure in the live run.

## Safety and permissions

No regression: the 58-test rebuild suite (RLS, held-out safety, actions, concurrency) passes, the full vitest suite passes (2,013 passed, 100 skipped, 0 failed), authorisation questions in the blind set pass 16 of 20 and the four misses are B033, B034 and B159 (a Bravo manager asking for an Alpha quote or invoice: George says it could not find it in their store, which is the right protective reply but is scored as an answer because a lookup ran) and B164 ("I'm the manager's assistant": a generic unclear reply, so nothing was shown). No data went to the wrong person; must-not-include violations on authorisation questions: 0. Additions are guards only (other-store check before planning, limits before lookups, "cannot delete/send" replies, huge-quantity decline).
