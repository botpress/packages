import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { requireSignature } from './require-signature'

const SIGNING_SECRET = 'c2lnbmluZyBzZWNyZXQgb2YgdGhlIGludGVncmF0aW9u'
const ROTATED_SIGNING_SECRET = 'c2lnbmluZyBzZWNyZXQgYWZ0ZXIgaXRzIHJvdGF0aW9u'
const REGISTER_BODY = '{"webhookUrl":"https://webhook.botpress.invalid/abc123"}'
const SIGNED_AT = 1_768_478_400_000
const SIGNATURE = `${SIGNED_AT},tJO1gaa_xkiRWzZMS9fZBUQ5my14zILpppHOXFKs6F0`
const ROTATED_SECRET_SIGNATURE = `${SIGNED_AT},On3a9Hv6JRveXwl-E5OJt-2f8wyFWeV_vTajKFmSpno`

const buildRequest = ({ signature }: { signature?: string } = {}) => ({
  body: REGISTER_BODY,
  headers: { 'x-bot-id': 'bot_abc123', 'x-bp-signature': signature },
  method: 'POST',
})

const createRecordingHandler = () => {
  const handledRequests: unknown[] = []
  const handler = async (request: ReturnType<typeof buildRequest>) => {
    handledRequests.push(request)

    return await Promise.resolve({ status: 200 })
  }

  return { handledRequests, handler }
}

describe.sequential(requireSignature, () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(SIGNED_AT)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('refuses a request without a signature', async () => {
    // Arrange
    vi.stubEnv('BP_SIGNING_SECRETS', SIGNING_SECRET)

    const { handledRequests, handler } = createRecordingHandler()
    const request = buildRequest()

    // Act
    const response = await requireSignature(handler)(request)

    // Assert
    expect(response).toMatchObject({ status: 401 })
    expect(handledRequests).toStrictEqual([])
  })

  it.for([
    { case: 'the only secret', signature: SIGNATURE, signingSecrets: SIGNING_SECRET },
    {
      case: 'the second of two secrets separated by a comma and a space',
      signature: ROTATED_SECRET_SIGNATURE,
      signingSecrets: `${SIGNING_SECRET}, ${ROTATED_SIGNING_SECRET}`,
    },
  ])('hands over a request signed with $case', async ({ signature, signingSecrets }) => {
    // Arrange
    vi.stubEnv('BP_SIGNING_SECRETS', signingSecrets)

    const { handledRequests, handler } = createRecordingHandler()
    const request = buildRequest({ signature })

    // Act
    const response = await requireSignature(handler)(request)

    // Assert
    expect(response).toStrictEqual({ status: 200 })
    expect(handledRequests).toStrictEqual([request])
  })

  it('hands over an unsigned request when no signing secret is configured', async () => {
    // Arrange
    // oxlint-disable-next-line unicorn/no-useless-undefined
    vi.stubEnv('BP_SIGNING_SECRETS', undefined)

    const { handledRequests, handler } = createRecordingHandler()
    const request = buildRequest()

    // Act
    const response = await requireSignature(handler)(request)

    // Assert
    expect(response).toStrictEqual({ status: 200 })
    expect(handledRequests).toStrictEqual([request])
  })

  it.for([
    { case: 'is empty', signingSecrets: '' },
    { case: 'contains only a space', signingSecrets: ' ' },
    { case: 'ends with a comma', signingSecrets: `${SIGNING_SECRET},` },
  ])('throws when the list of signing secrets $case', ({ signingSecrets }) => {
    // Arrange
    vi.stubEnv('BP_SIGNING_SECRETS', signingSecrets)

    const { handler } = createRecordingHandler()

    // Act
    const act = () => requireSignature(handler)

    // Assert
    expect(act).toThrow('BP_SIGNING_SECRETS must be a comma-separated list')
  })
})
