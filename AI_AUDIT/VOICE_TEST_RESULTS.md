# Voice test results

> **Status on 2026-12-17 (end of day):** these results are from pass 129 (early 2026-12-17) and were **not re-run** after the later intelligence phase and completion pass. Those passes changed server code only (`supabase/functions/_shared/ai`: follow-ups in `carry.ts`, constraints, routing, clarifications, the stale-data wording); the web bundle is unchanged. The voice screens and libraries did not change, but the answers spoken come from the changed server code, so re-run the 29 scenarios before the pilot. Current overall status: `FINAL_REMAINING_GAPS.md`.

**What ran:** 29 scenarios in real headless Chrome through the real React app (`ai/tests/ui/voice.ui.cjs`), against the real chat handler and database rules, with a scripted microphone, a stand-in speech-to-text and text-to-speech provider (no paid service, no real voice), and local fault knobs (delay, drop, duplicate, split, fail). Result: **29 of 29 pass** (`AI_AUDIT/EVIDENCE/voice-results.json`, full-run log `voice-run-full.log`). Scenario 4 failed in the full run because the test expected a spoken draft reply while the product correctly hands the draft over as a card in the chat; the test was corrected and re-run (pass).
Status of all rows: **BROWSER VERIFIED**. Nothing here is **DEVICE VERIFIED**.

| # | What the spec asked | Scenario | Result |
|---|---|---|---|
| 1 | Interrupt mid-speech with a corrected question | 1 | PASS: the old clip never resumes (checked over 7 s) |
| 2 | Change the question while speaking | 2 | PASS |
| 3 | Cancel an answer with "stop" | 3 | PASS: audio stops, nothing sent |
| 4 | The exact six-turn conversation | 4 | PASS: $2,400 / 24 units, $3,000 at 12 weeks, $2,200 under 5 on hand, excluding on order, reorder, draft within $2,000 (14 units, $1,400.00) |
| 5 | Hold to talk | 5 | PASS: sends once on release, a cancelled press sends nothing |
| 6 | Dictation | 6 | PASS: words land in the box, nothing sent |
| 7 | Read aloud in chat | 7 | PASS: only when switched on |
| 8, 9 | Mute microphone, mute speaker | 8, 9 | PASS. **Real defect found and fixed:** a muted speaker still asked the server for (paid) voice clips; now no clip is requested or played, captions stay |
| 10 to 13 | Voice commands: repeat, slower, read the rest, show it instead | 10 to 13 | PASS (exact phrases, handled on the device, no model call; "slower" says honestly that speed cannot change) |
| 14 | Voice and text with context kept | 14 | PASS |
| 15, 16 | Microphone denied / revoked | 15, 16 | PASS: clear message, no crash, typing still works |
| 17, 18 | Network lost and restored (18 is the same test as 17) | 17 | PASS |
| 19 | Delayed audio | 19 | PASS |
| 20 | Duplicate events | 20 | PASS: no double playback |
| 21 | Stream split into tiny chunks | 21 | PASS |
| 22 | Audio playback failure | 22 | PASS: words stay on screen, no loop |
| 23 | Empty transcription | 23 | PASS: asks again |
| 24 | Misheard question | 24 | PASS: what was heard is shown; George answers or asks |
| 25 | Background noise | 25 | PASS: does not start a question |
| 26 | George's own voice picked up by the microphone | 26 | PASS: does not interrupt him (in the harness, a simulated loop) |
| 27 | Pause inside a sentence under 1.5 s | 27 | PASS: one question |
| 28 | "No, I meant ABC" | 28 | PASS: replaces the prefix, keeps the weeks and limits |
| 29, 30 | Closing / new chat while speaking | 29, 30 | PASS: audio stops, microphone released, old context gone |

## Measured in the browser
Barge-in (a spoken interruption stops George's audio) takes about 0.5 s in the harness. Time to first audio and round-trip speech latency are **not** reported: the stand-in speech provider answers instantly, so any number would measure the stub.

## Android inspection (read from the project, not run on a phone)
`Bridge.java` allows media playback without a tap; the web chrome client asks for the Android `RECORD_AUDIO` permission at runtime when the page asks for the microphone; the manifest declares `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS`. There are no Bluetooth permissions, so Bluetooth headset routing is **unverified**. The debug APK builds from the current web code (`android/app/build/outputs/apk/debug/app-debug.apk`).

## Physical-device acceptance checklist (all UNVERIFIED)
Install the rebuilt APK, then on a real phone: 1) first tap on Talk shows the Android microphone prompt; deny and see the message; allow and continue. 2) Ask the six-turn conversation hands-free and confirm every spoken answer matches the card. 3) Speak over George with the phone speaker, then with earbuds; confirm he stops and does not hear himself. 4) Pair a Bluetooth headset: confirm the microphone and the voice both use it, and what happens when it disconnects mid-answer. 5) Lock the screen mid-answer and return. 6) Take a phone call mid-session. 7) Walk into a weak-signal area and back. 8) Noisy shop floor: check false starts. 9) Accents and spoken codes ("E L F", "ELF zero zero one"). 10) Battery and heat over a ten-minute session. 11) Real voice speed and the cost per answer with the live provider.
