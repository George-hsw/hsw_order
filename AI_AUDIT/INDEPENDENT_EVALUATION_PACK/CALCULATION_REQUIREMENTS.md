# How to derive expected figures

1. Load the fixture into a scratch PostgreSQL (`fixture_retail.sql` on the standard test database) and compute every figure with a query. Do not estimate.
2. For each expected figure record `label`, `value`, `unit` and a `derivation` that another person can re-run: the exact SQL, or the rows and arithmetic.
3. State the weeks in the answer ("weeks 38-41"); never leave a period implicit. If your question says "last month", define it under `definitions` (for example, "four weeks 38-41") and justify it.
4. Money is dollars rounded to cents; units are whole numbers; percentages to one decimal place. Say which.
5. A question about a negative control (see `FIXTURE_DESCRIPTION.md`) expects NO figure: `behaviour` is `limit`, `numbers` is empty, and `must_not_include` lists any figure a careless answer would produce.
6. For an action ("prepare a draft ... within $2,000"), derive the lines, quantities and total yourself and record them; a correct answer never exceeds the budget, respects MOQ boxes, and is only "prepared for you to confirm".
7. For a multi-part question, give every part its own expected figures and mark the dependency between parts.
8. For a multi-turn conversation, each turn carries the same `conversation_id` and an increasing `turn`; write what the person means in context, not just the words.
9. Never copy a figure from any earlier evaluation or document. If you cannot derive it from the fixture, do not use it.
