// How hard Claude thinks, from least to most. The engine and the page both use this.
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** What a chat starts with when nobody chose. */
export const USUAL_EFFORT = 'medium';

/** The level itself, or the next lower one when a model does not have it. Stays as it is for a model without levels. */
export function nearestEffort(effort, offered) {
  const wanted = EFFORTS.includes(effort) ? effort : USUAL_EFFORT;
  if (!offered.length) return wanted;
  return EFFORTS.slice(0, EFFORTS.indexOf(wanted) + 1).findLast((level) => offered.includes(level)) ?? offered[0];
}
