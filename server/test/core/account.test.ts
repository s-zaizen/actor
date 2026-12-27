import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { accountProblem } from '../../src/core/account.ts'

/** Which of an agent's failures are the account's doing, by the words the agents and the places really use. */
describe('what an agent says of a call that failed', () => {
  it("is the account's doing when the key is refused, the credit is gone or a limit is reached", () => {
    for (const said of [
      '401: {"message":"API key expired.","code":401,"metadata":{"headers":{"WWW-Authenticate":"Bearer error=\\"invalid_token\\""}}}',
      '401: {"message":"No auth credentials found","code":401}',
      '402: {"message":"This request requires more credits, or fewer max_tokens. You requested up to 937354 tokens, but can only afford 850631.","code":402}',
      '402: {"message":"This request would exceed your available credits given your current in-flight requests.","code":402}',
      '403: {"message":"Key limit exceeded","code":403}',
      'Invalid API key · Please run /login',
      'Credit balance is too low',
      'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired."}}',
      'Claude AI usage limit reached|1766500000',
      "You've hit your limit · resets 3am",
      'unexpected status 401 Unauthorized: {"error":{"message":"User not found.","code":401}}',
    ])
      assert.equal(accountProblem(said), true, said)
  })

  it('is not when the place is busy, the model erred, or a number only looks like a status', () => {
    for (const said of [
      '429: {"message":"Provider returned error","code":429,"metadata":{"raw":"acme/coder-1 is temporarily rate-limited upstream. Please retry shortly."}}',
      'API Error: 529 Overloaded',
      '503: {"message":"No endpoints available"}',
      '403: {"message":"The input was flagged by moderation","code":403}',
      'The model did not hand in the form.',
      'devcontainer exec exited with 1',
      'The test on line 401 of greet.test.js fails, and 402 passes.',
      '',
    ])
      assert.equal(accountProblem(said), false, said)
  })
})
