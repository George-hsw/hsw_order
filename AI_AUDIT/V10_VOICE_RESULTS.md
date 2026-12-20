# V10 voice: listening while George is thinking

## Design
The Talk session (`src/lib/ai/talkSession.ts`) already kept its lifecycles apart: microphone capture (`rec`, only in `listening`), transcription (`d.hear`), the backend request (`d.answer`, with an `AbortController`), and playback (one `SpeechQueue` owner). V10 adds a **second, separate capture lifecycle that runs only while George is thinking**:

* It opens after `REVISE_AFTER_MS` (600 ms) of thinking, so a quick answer never opens it; it is cancelled when the turn ends, is replaced, or the session stops, pauses or the microphone is muted. Hold-to-talk never opens it.
* What is said into it is a **revision**, decided by code from the words:
  * cancel ("cancel", "never mind", "forget it", "scrap that", "stop") → the request is aborted, the session pauses, nothing is spoken, and the person is told *"Cancelled. If anything was already prepared it is waiting in the chat, for you to confirm or discard."*
  * correction (starts with "actually", "make that", "I mean", "instead", "change it to", "sorry", "wait") → the request is aborted and a **new revision** is sent: the earlier words, then the correction. The superseded answer, if it ever arrives, is **never shown, spoken or applied** (revision check on every late event, as for the existing barge-in).
  * anything else → kept and asked after the current answer finishes (nothing is lost, nothing is mixed into the first request).
* Same words heard twice within 3 s are one revision (duplicate prevention). A revision that arrives after George has started speaking is a new turn, unless it is **George's own voice coming back** (echo: words that appear in what he is saying/said are discarded, `isEcho`).
* On the server, a budget in a corrected request is read from the **last** amount when the person corrected themselves (`lastAmount`): "within $5,000. Actually make that $2,000" is a $2,000 draft. Without a correction cue the first amount stands.

## What stopping audio does *not* do
Aborting a request does not reverse anything the server already did. A draft the superseded request had already saved remains a **proposal that only the person's own tap can confirm** (it is `proposed`, never applied, and expires); it is not shown in the voice panel for the revised request. The voice panel says so on cancel. We never claim a cancel undid an action.

## Tests
Unit (`talkSession.test.ts`, 7 new tests; `src/lib/ai` 204 pass):
second microphone opens while thinking and is separate from the turn's recording; correction replaces the request with both sets of words and the superseded answer never reaches the screen or the speaker; duplicate revision is one; "never mind" cancels and a late answer is dropped; a different question is queued and asked after the first answer; echo is not taken for the person; hold-to-talk and a muted microphone open no second microphone.

Browser, real React app, scripted microphone and backend (`ai/tests/ui/voice.ui.cjs`; the 31 existing scenarios are kept):

| # | Scenario | Result |
|---|---|---|
| 31 | two interruptions in a row | PASS |
| 32 | "stop" then a fresh question | PASS |
| 33 | **"within $5,000" then, while George is thinking, "actually make that $2,000"**: two requests sent (the second carries both), the answer shown says $2,000 and not $5,000 | PASS |
| 34 | "never mind" while thinking: paused, nothing played, told anything prepared waits in the chat | PASS |
| 35 | a different question said while thinking: asked after the first, as its own question | PASS |

The full 35-scenario run result is in `V10_FINAL_ACCEPTANCE.md` (it reruns all scenarios on one fresh database).

## Not verified
* No physical device, real microphone, Bluetooth headset, speaker echo or a real browser speech engine: the microphone and audio are scripted (as in the 31 existing scenarios). Echo protection is text-based (it compares the transcript with what George said); acoustic echo cancellation remains the browser's.
* Superseded requests still run on the server to completion (the abort stops the client waiting; the server may already be generating speech for it). A server-side cancel by request id is not built (gap R-07).
* Mobile: web change; Android carries its own copy of the site, so `npm run cap:sync` and an Android rebuild are needed before the app has it.
