import { createSignatureVerifier } from './request-signature-verifier'

type SignedRequest = {
  body?: string | undefined
  headers: Record<string, string | undefined>
  method: string
}

type UnauthorizedResponse = {
  body: string
  status: typeof UNAUTHORIZED_STATUS
}

const UNAUTHORIZED_STATUS = 401

const _parseSigningSecrets = (commaSeparatedSecrets: string | undefined): string[] => {
  if (commaSeparatedSecrets === undefined) {
    throw new Error('BP_SIGNING_SECRETS is not set. It must contain the signing secrets of the bot or integration')
  }

  const signingSecrets = commaSeparatedSecrets.split(',').map((secret) => secret.trim())

  if (signingSecrets.includes('')) {
    throw new Error('BP_SIGNING_SECRETS must be a comma-separated list of signing secrets, without empty values')
  }

  return signingSecrets
}

/**
 * Wraps the handler of a self-hosted bot or integration so that it only
 * receives requests signed by Botpress. Any other request gets a 401 response.
 *
 * The signing secrets come from the `BP_SIGNING_SECRETS` environment variable,
 * separated by commas. The `bp dev` command sets the variable for development
 * bots and integrations, starting with version 7.2.0 of the Botpress CLI.
 *
 * @throws When `BP_SIGNING_SECRETS` is not set or contains an empty secret.
 *
 * @example
 * ```typescript
 * class SignedIntegration extends bp.Integration {
 *   public override readonly start = (port?: number) => serve(requireSignature(this.handler), port)
 * }
 * ```
 */
export const requireSignature = <TRequest extends SignedRequest, TResponse>(
  handler: (request: TRequest) => Promise<TResponse>
): ((request: TRequest) => Promise<TResponse | UnauthorizedResponse>) => {
  const signingSecrets = _parseSigningSecrets(globalThis.process.env['BP_SIGNING_SECRETS'])
  const signatureVerifier = createSignatureVerifier({ sharedSecrets: signingSecrets })

  return async (request) => {
    const isSignatureValid = await signatureVerifier.verify({
      headers: request.headers,
      method: request.method,
      rawBody: request.body,
    })

    if (!isSignatureValid) {
      return {
        body: JSON.stringify({ message: 'The signature of the request is missing or invalid' }),
        status: UNAUTHORIZED_STATUS,
      }
    }

    return await handler(request)
  }
}
