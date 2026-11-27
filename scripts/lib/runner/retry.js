// Retries are restricted to infrastructure failures. Assertion failures and
// ordinary application errors are never retried.
import { isInfrastructureError, InfrastructureError } from '../drivers/sdk.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));

export async function withRetries(fn, { retries = 0, baseDelayMs = 150, onRetry = () => {} } = {}) {
  const attemptsAllowed = Math.max(1, Number(retries) + 1);
  let lastError;
  for (let attempt = 1; attempt <= attemptsAllowed; attempt++) {
    try {
      return { value: await fn({ attempt }), attempts: attempt, retries: attempt - 1 };
    } catch (err) {
      lastError = err;
      if (attempt >= attemptsAllowed || !isInfrastructureError(err)) throw err;
      onRetry({ attempt, error: err });
      await sleep(baseDelayMs * attempt);
    }
  }
  throw lastError ?? new InfrastructureError('Retry loop exhausted');
}
