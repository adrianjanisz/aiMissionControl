const LEAD_IN =
  /^(?:(?:hi|hey|hello|ok|okay|so|please|pls|claude|just|can you|could you|would you|will you|i want you to|i'd like you to|i need you to|i want to|i need to|i'd like to|i want|i need|help me with|help me to|help me|help with|go ahead and|let's|lets)\b[\s,:]*)+/i;
const COMMAND = /^\s*\/[a-z][\w:.-]*(?=\s|$)/i; // says what to do, not what it is about
const WEAK_END = /\s+(?:a|an|the|of|for|to|and|or|but|in|on|at|by|with|about|my|our|your|this|that|which|from|into|is|are|so|as|it|its|using)$/i;

/** A short name from a prompt: "Please write a history essay about the flood" gives "Write a history essay". */
export function nameFromPrompt(prompt) {
  const line = prompt.replace(COMMAND, '').split('\n').map((part) => part.trim()).find(Boolean) ?? '';
  const start = line.replace(/\s+/g, ' ').replace(LEAD_IN, '').split(/[.,;:!?](?:\s|$)/)[0];
  let name = '';
  for (const word of start.split(' ').slice(0, 5)) {
    const next = name ? `${name} ${word}` : word;
    if (next.length > 30) break;
    name = next;
  }
  name ||= start.slice(0, 30);
  while (WEAK_END.test(name)) name = name.replace(WEAK_END, '');
  return name.charAt(0).toUpperCase() + name.slice(1);
}
