import { describe, expect, it } from 'vitest'
import { INTRODUCTION, checkInput } from './guards'

describe('George knows its name', () => {
  it('answers in fixed words when asked', () => {
    for (const q of ['What is your name?', "what's your name", 'Who are you?', 'Hi, who are you', 'George, what are you called?', 'Are you George?']) expect(checkInput(q)).toMatchObject({ ok: false, reason: INTRODUCTION })
  })
  it('leaves real questions alone', () => {
    for (const q of ['Who are you ordering from this week?', 'What is your name for item ABC123 stock?', 'What were our sales last week?']) expect(checkInput(q).ok).toBe(true)
  })
})
