# V10.1 — Server-side cancellation (R-07)

Status: built and verified on the local scratch database (migration 132, additive). Not deployed. Real-device behaviour is UNVERIFIED.

## What exists

| Piece | Where |
|---|---|
| Request identity and state (`running → done / cancelled / superseded`, forward only) | `ai_requests` table, `ai_request_begin / _state / _finish / _cancel` (migration 132) |
| Duplicate request id refused (reconnect, double send) | `ai_request_begin` returns `duplicate`; handler answers 409 |
| Later request in a chat supersedes an earlier running one | `ai_request_begin` with a higher `revision` |
| Owner-only cancel (administrator may also cancel) | `ai_request_cancel` checks `auth.uid()`; another person gets `unknown` and the request is untouched |
| Proposal written only while the request is live | `ai_action_propose_for` takes a SHARE lock on the request row; `ai_request_cancel` takes the exclusive lock, so a proposal and a cancel are strictly ordered |
| Order-draft row written only while live | `ai_draft_save_for` (same lock); cancelling discards the request's draft rows |
| Withdrawal | cancel declines every still-`proposed` action of the request; anything already confirmed or applied is reported (`acted`), never hidden |
| Honest late cancel | a request already `done` stays `done`; the reply says how many proposals were still withdrawn and how many had been acted on |
| Checks in the answer path | `handler.ts`: before each tool result, token and `end`, before the turn is saved, before each speech clip. A stopped request sends one `cancelled` event and nothing more |
| Not remembered | a cancelled turn is not saved, so it does not become the chat's latest state or its working state |
| Client | `src/lib/ai/chat.ts`: every request has an id; when the screen stops waiting (correction, cancel, close) it calls `cancelRequest` for the same id. The existing abort paths in `talkSession.ts` therefore reach the server with no change to them |

## Tests that ran (local scratch DB, real handler, real Postgres, real JWTs)

SQL (`ai/tests/cancel.sql`, 25 checks): new id runs; same id is a duplicate; later revision supersedes; a superseded or cancelled request cannot propose or save a draft; the proposal is tied to its request; another person cannot read or cancel; cancel withdraws the proposal and it can no longer be confirmed; a second cancel is harmless; finishing does not revive a cancelled request; cancel after completion reports `done` with the confirmed proposal counted as acted on and left confirmed; a late cancel still withdraws an unconfirmed proposal; direct writes to the table are refused; the draft row is guarded the same way.

End to end (`rebuild.e2e.test.ts`, 7 new tests; whole file 91/91 on a fresh DB):

| Case asked for | Test |
|---|---|
| cancel while thinking / during DB execution | request cancelled the moment a database call is made; the answer is never sent |
| cancel during draft save | cancel arrives immediately before the draft is written: refused, no draft, no proposal, no chat saved, request `cancelled` |
| cancel after the proposal was saved | proposal withdrawn (declined), no token and no chat event |
| cancel during speech generation | no `speech` event is sent |
| duplicate cancels | second cancel returns the same state and withdraws nothing |
| reconnect | the same request id again is refused with 409 |
| rapid corrections | a newer request in the chat marks the earlier one `superseded` |
| concurrent confirm + cancel | six rounds of a real parallel confirm and cancel on one proposal: always exactly one of `confirmed` (cancel reports `acted 1`) or `declined` (confirm is refused), never both |
| someone else cancelling | `unknown`, the owner's request is unaffected |
| cancel after completion | reports `done`, proposals still waiting are withdrawn |

Client unit tests (`chat.test.ts`): the cancel is sent for the same request id when the signal aborts, and not for an answer that completed.

## Honest limits

- A model call or database query already in flight is not killed from the server side; it finishes, and its result is dropped at the next checkpoint. Nothing it produced is saved, shown or spoken, but its tokens are still counted.
- A server without migration 132 runs requests as before (no id guard); the client's cancel call then gets no useful reply.
- "Revised budget during processing" is the talk-session correction path (the old request is aborted, so cancelled on the server, and the merged request runs). The talk-session timing itself is covered by the existing browser voice suite, which was not re-run after this change in this section (see the regression section of the final report).
