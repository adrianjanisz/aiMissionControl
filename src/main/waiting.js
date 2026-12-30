// What to say while Claude's servers do not answer. Claude Code tries again by itself, up to ten times in a few minutes.

/** `message` is the SDK's api_retry. '' when it is not worth a word: a second try mostly works right away. */
export function whyWaiting({ attempt, error_status: status, error, no_response: silent, usage_limit: limit }) {
  if (limit) return 'Waiting for your limit to reset';
  if (attempt < 2) return '';
  if (silent) return 'No answer yet, trying again';
  if (!status) return 'No connection, trying again';
  return status === 429 || error === 'overloaded' ? 'Claude is busy, trying again' : 'Claude has a problem, trying again';
}
