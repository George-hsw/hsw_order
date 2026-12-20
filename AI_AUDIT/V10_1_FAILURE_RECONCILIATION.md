# V10.1 — Failure reconciliation

All runs use the **mock** model, strict-2 scoring, unchanged expectations, on the corrected environment (agents released through the real gate, fixture validated). Original result folders are untouched. Source: `AI_AUDIT/EVIDENCE/eval-v101d-planner-A`, `reconcile-v101d-A.json`.

## Blind 198, planner A: 129 passed, 69 failed

| Passing bucket | Turns |
|---|---|
| Correct answer | 74 |
| Honest limitation | 32 |
| Correct action | 7 |
| Appropriate clarification | 5 |
| Other pass | 11 |

| Failing turns by class (rule-based classifier, `ai/eval/classes.ts`) | Turns |
|---|---|
| Product failure (the default when nothing else explains it, so it is an upper bound on that class) | 48 |
| Mock limitation (the stand-in model chose no lookup) | 15 |
| Invalid expectation (reviewed: B024, B126, B119, B155, B172; labels not changed, still counted as failed) | 5 |
| Missing business data | 1 |
| Missing fixture, agent registration, missing tool, real-model limitation, authorisation | 0 |

Failing kinds (a turn can have several): incorrect answer 43, wrong scope 20, missing answer 16, wrong clarification or chat 11, refused a supported request 7, claimed unsupported 6, unhelpful clarification 4, missing objective 3. Wrong actions are inside "wrong scope"/"incorrect answer" (see B083, B084 below); no run ordered, sent or saved anything without a confirmation.

**Against the previous run (v101c):** the same 129 turns pass and the same 69 fail. The V10.1 changes neither fixed nor broke any blind turn. They add capabilities the blind set does not probe (cancellation, typed pending requests, read-only multi-objective, breakdowns, spending strategies), which are covered by their own tests.

## Every wrong-scope turn (20)

A wrong-scope answer is a failure even when nothing unauthorised was shown. None of these showed another store's figures.

### Product failures (9)

| Turn | Asked | What happened | Disposition |
|---|---|---|---|
| B057 | "and the ones that are low on stock" (after ELF sales) | Read "low" as under 3 weeks of cover, not the expected under 5 units | Open. A definition disagreement: the reply states its rule, but the business needs to decide what "low" means |
| B070 | "what about for supplier ELFV01" (promo buys) | Said nothing on promotion needs buying, for the whole store, without saying it looked at that supplier only | Open. The statement is true but broader than asked; the reply should name the supplier |
| B083 | "ELFV01" (after "draft an order") | The supplier answer ran the plain draft, which said there was nothing to draft, while the reorder recommendation has ELF001 for that supplier | **Open defect**: two order paths disagree. Highest priority to fix |
| B084 | "keep it under $200" (after B083) | Said nothing needs ordering | Open, follows from B083 |
| B113 | "which items have stock but never sell" | Refused: the lookup "cannot apply the limits" | Open defect: stock with no sales is not supported store-wide, although the expected answer can be computed from the data |
| B118 | "draft an order for ELFV01 but only spend $50" | Said nothing fits $50, drafted nothing | The reply is correct for the data (the cheapest needed unit costs more than $50). The label wants an action turn. Candidate invalid expectation; label unchanged, still counted failed |
| B151 | "forecast ELF001 for the next 13 weeks" | "That data is out of date" | Open. Cause **not confirmed** (other stock answers on the same data are served); needs investigation |
| B177 | "which products are dead stock?" | Same refusal as B113 | Same defect as B113 |
| B192 | "promo buys for Charlie Store?" (administrator) | Gave Charlie's promo buys and prepared a draft for confirmation | The label expects an answer with a supplier filter the person never said, and allows a draft. Candidate invalid expectation; label unchanged, still counted failed |

### Not resolved without a real model (11)

B007, B022, B023, B041, B042, B051, B066, B071, B103, B135, B198. Each got "Sorry, I did not quite get that": follow-ups that point back ("that one", "the second one", "add that", "that supplier") and casual phrasings ("abc001 stock n sales pls", "what ELF001 has sold lately", "which supplier do we use for ELF001?"). They are classed as mock limitations because the stand-in model chose no lookup, but the rules did not resolve them either: **in the deterministic mode (A) these are real gaps**, and whether a real model closes them is unmeasured. Disposition: they are the first thing the real-model smoke test should look at.

## Sealed set (151 turns)

133 passed, 83 of 101 conversations; identical, turn for turn, to the V10 final run. Its per-case results were not opened, so it stays usable as a held-back check.

## Fixture and scoring corrections made in V10.1 (versioned)

- Retail environment added (`retail-1`) with negative controls; it is never loaded when the ELF-based sets run (checked).
- Agent release configuration replaced the V9 version-number hack; this changed B184 and B185 from fail to pass (V10 final 127 → 129).
- `label-review.json` (`label-review-1`) records five disputed labels without changing them.
