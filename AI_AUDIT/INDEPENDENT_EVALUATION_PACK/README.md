# Independent evaluation authoring pack

**Purpose.** To let a reviewer who has NOT seen the system's failures write a fresh, unseen evaluation set that tests whether the George assistant generalises. This pack deliberately contains no existing evaluation question, no answer key, no result, no routing rule and no description of how George decides anything.

**Who you are.** An independent reviewer (a person, or an AI that has not worked on this system). Do not read the application source code before you have finished writing and sealing your dataset. Everything you need is in this folder.

## What you get
| File | What it is |
|---|---|
| `DATA_DICTIONARY.md` | The business data George can read: tables, columns, grain, what each means |
| `BUSINESS_DEFINITIONS.md` | The supported business terms (weeks of cover, overdue, promotional cost ...) |
| `FIXTURE_DESCRIPTION.md` | The synthetic retail environment `retail-1`: what exists, what is deliberately missing or stale |
| `IDENTIFIERS.json` | Every store, user, role, supplier, item and period in the fixture (generated from the loaded database) |
| `ROLES_AND_PERMISSIONS.md` | Who may see and do what |
| `fixture_retail.sql` / `fixture_retail_clear.sql` | The fixture itself, so you can compute every expected number yourself from the data |
| `EVALUATION_SCHEMA.json` | The JSON schema your dataset must follow |
| `CALCULATION_REQUIREMENTS.md` | How each expected figure must be derived and recorded |
| `SEALING.md` | How to seal the dataset (hash it) BEFORE it is ever run |
| `EXECUTION.md` | How the dataset is run and scored afterwards |
| `AUTHORING_CHECKLIST.md` | Coverage and quality checklist |

## Rules
1. Write questions the way a store manager, a buyer or head office would actually say them, including loose, short, misspelt, multi-part and corrective turns.
2. Do not write questions to fit what you think the assistant can do. Include things it may not be able to do; the expected behaviour is then an honest limitation.
3. Compute every expected figure yourself from `fixture_retail.sql` (see `CALCULATION_REQUIREMENTS.md`). Record the derivation.
4. Do not run the dataset against the assistant before sealing it. Do not edit it after sealing.
5. Never put a real customer, supplier or credential in a question. Everything here is synthetic.
