import { describe, expect, it } from 'vitest'
import { fcmFailure, fcmMessage, importKey, jwtClaims, parseServiceAccount, pushData, sameSecret, sendAll, signJwt } from './push'

const STORE = 'aaaaaaaa-0000-0000-0000-000000000001'

describe('what a push may carry', () => {
  it('keeps the agreed fields, as strings, and drops anything else', () => {
    expect(pushData({ title: ' Stock transfer from Bravo to copy ', body: '2 items', group: 'Stock', view: 'transfers', storeId: STORE, extra: 'x', customer: 'Jane' }))
      .toEqual({ data: { title: 'Stock transfer from Bravo to copy', body: '2 items', group: 'Stock', view: 'transfers', storeId: STORE } })
    expect(pushData({ title: 'V100 order', group: 'Orders', view: 'order', storeId: STORE, vendor: 'V100', show: 'low' }))
      .toEqual({ data: { title: 'V100 order', body: '', group: 'Orders', view: 'order', storeId: STORE, vendor: 'V100', show: 'low' } })
  })
  it('refuses what the phone would not show, or should not show on a lock screen', () => {
    expect(pushData({ group: 'Stock' })).toEqual({ error: 'A push needs a title' })
    expect(pushData({ title: 'x', group: 'Transfers' })).toEqual({ error: 'Unknown group: Transfers' })
    expect(pushData({ title: 'x', group: 'Stock', view: 'nowhere' })).toEqual({ error: 'Unknown view: nowhere' })
    expect(pushData({ title: 'x', group: 'Stock', view: 'order', storeId: 'not-a-store' })).toEqual({ error: 'storeId is not a store id' })
    expect(pushData({ title: '3 invoices overdue', body: '$1,200 is past due', group: 'Money' })).toEqual({ error: 'A push must not show an amount' })
    expect(pushData(null)).toEqual({ error: 'A push needs a title' })
  })
  it('a show other than low or new, and a store with no view, are left out', () => {
    expect(pushData({ title: 'x', group: 'Stock', view: 'order', show: 'all' })).toEqual({ data: { title: 'x', body: '', group: 'Stock', view: 'order' } })
    expect(pushData({ title: 'x', group: 'Stock', storeId: STORE })).toEqual({ data: { title: 'x', body: '', group: 'Stock' } })
  })
  it('is a data-only FCM message with high priority', () => {
    expect(fcmMessage('tok', { title: 't', body: '', group: 'Stock' })).toEqual({ message: { token: 'tok', data: { title: 't', body: '', group: 'Stock' }, android: { priority: 'high', ttl: '86400s' } } })
  })
})

describe('signing in to Google as the service account', () => {
  it('reads the key file, and nothing that is not one', () => {
    const sa = { type: 'service_account', project_id: 'hsw', client_email: 'push@hsw.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nAA\n-----END PRIVATE KEY-----\n' }
    expect(parseServiceAccount(JSON.stringify(sa))).toEqual({ project_id: 'hsw', client_email: sa.client_email, private_key: sa.private_key, token_uri: undefined })
    expect(parseServiceAccount(undefined)).toBeNull()
    expect(parseServiceAccount('not json')).toBeNull()
    expect(parseServiceAccount(JSON.stringify({ ...sa, private_key: 'x' }))).toBeNull()
  })
  it('asks for the FCM scope, for one hour', () => {
    const c = jwtClaims({ project_id: 'hsw', client_email: 'a@b', private_key: '' }, 1000)
    expect(c).toEqual({ iss: 'a@b', scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: 1000, exp: 4600 })
  })
  it('signs an RS256 token Google can check with the public key', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
    const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
    const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der)).replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`
    const jwt = await signJwt({ iss: 'a@b', iat: 1 }, await importKey(pem))
    const [h, p, s] = jwt.split('.')
    const dec = (x: string) => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (x.length % 4)) % 4)), (c) => c.charCodeAt(0))
    expect(JSON.parse(new TextDecoder().decode(dec(h)))).toEqual({ alg: 'RS256', typ: 'JWT' })
    expect(JSON.parse(new TextDecoder().decode(dec(p)))).toEqual({ iss: 'a@b', iat: 1 })
    expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', pair.publicKey, dec(s), new TextEncoder().encode(`${h}.${p}`))).toBe(true)
    // the key as it often arrives from a secret store, with its line breaks written as \n
    expect((await signJwt({ a: 1 }, await importKey(pem.replace(/\n/g, '\\n')))).split('.')).toHaveLength(3)
  })
})

describe('what FCM said', () => {
  const err = (status: string, errorCode?: string, message = '') => JSON.stringify({ error: { status, message, details: errorCode ? [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode }] : [] } })
  it('turns off a token FCM no longer knows', () => {
    expect(fcmFailure(404, err('NOT_FOUND', 'UNREGISTERED', 'Requested entity was not found.')).drop).toBe(true)
    expect(fcmFailure(403, err('PERMISSION_DENIED', 'SENDER_ID_MISMATCH')).drop).toBe(true)
    expect(fcmFailure(400, err('INVALID_ARGUMENT', 'INVALID_ARGUMENT', 'The registration token is not a valid FCM registration token')).drop).toBe(true)
  })
  it('keeps the token when the fault is the message, the key or Google', () => {
    expect(fcmFailure(400, err('INVALID_ARGUMENT', 'INVALID_ARGUMENT', 'Invalid value at message.data'))).toEqual({ drop: false, error: '400 INVALID_ARGUMENT: Invalid value at message.data' })
    expect(fcmFailure(401, err('UNAUTHENTICATED')).drop).toBe(false)
    expect(fcmFailure(429, err('RESOURCE_EXHAUSTED', 'QUOTA_EXCEEDED')).drop).toBe(false)
    expect(fcmFailure(503, 'gateway down')).toEqual({ drop: false, error: '503 error' })
  })
})

describe('sending to everyone', () => {
  const u1 = 'u1', u2 = 'u2', u3 = 'u3'
  it('counts a person as reached when one of their phones was, and turns off only the dead tokens', async () => {
    const answers: Record<string, { status: number; body: string }> = {
      a: { status: 200, body: '{}' },
      b: { status: 404, body: JSON.stringify({ error: { details: [{ errorCode: 'UNREGISTERED' }] } }) },
      c: { status: 503, body: '' },
    }
    const r = await sendAll([u1, u2, u3], [{ token: 'a', user_id: u1 }, { token: 'b', user_id: u1 }, { token: 'c', user_id: u2 }], async (t) => answers[t], 2)
    expect(r.drop).toEqual(['b'])
    expect(r.outcomes).toEqual([
      { user_id: u1, ok: true, devices: 1, error: null },
      { user_id: u2, ok: false, devices: 0, error: '503 error' },
      { user_id: u3, ok: false, devices: 0, error: 'No phone registered' },
    ])
  })
  it('a network error is a failure for that phone, not the whole send', async () => {
    const r = await sendAll([u1], [{ token: 'a', user_id: u1 }, { token: 'b', user_id: u1 }], async (t) => { if (t === 'a') throw new Error('offline'); return { status: 200, body: '' } })
    expect(r.outcomes[0]).toEqual({ user_id: u1, ok: true, devices: 1, error: null })
    expect(r.drop).toEqual([])
  })
})

describe('the shared secret', () => {
  it('matches only the same secret', () => {
    expect(sameSecret('abc', 'abc')).toBe(true)
    expect(sameSecret('abc', 'abd')).toBe(false)
    expect(sameSecret('', 'abc')).toBe(false)
    expect(sameSecret('abc', 'abcd')).toBe(false)
  })
})
