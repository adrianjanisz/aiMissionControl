// Turns an agent's markdown into DOM. This is the only place where outside text becomes HTML,
// and it always goes through DOMPurify with a short allowlist.
import DOMPurify from 'dompurify';
import { Marked } from 'marked';
import { nameInLink } from '../file-names.js';
import { button, copyText, h, icon } from './dom.js';

const escapeHtml = (text) =>
  text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

// Harmless inline tags people do type in markdown. Any other tag is shown as the text it is.
const WEB = /^https?:/i;
const PLAIN_TAG = /^<\/?(?:br|b|i|em|strong|s|del|sub|sup|kbd)\s*\/?>$/i;

const markdown = new Marked({
  gfm: true,
  tokenizer: {
    // "Some text\n-" is almost always the start of a list. Reading it as a heading makes streaming text jump.
    lheading: () => undefined,
    // Same as the original, minus the mode where text after <code> or <pre> is left unescaped.
    tag(src) {
      const found = this.rules.inline.tag.exec(src);
      if (!found) return undefined;
      return { type: 'html', raw: found[0], text: found[0], block: false, inLink: false, inRawBlock: false };
    },
  },
  renderer: {
    html({ text }) {
      if (PLAIN_TAG.test(text.trim())) return text;
      return text.trimStart().startsWith('<!--') ? '' : escapeHtml(text);
    },
    // Nothing is fetched on the page's behalf: a picture becomes a link to it.
    image({ href, text }) {
      return `<a ${WEB.test(href) ? 'href' : 'data-file'}="${escapeHtml(WEB.test(href) ? href : nameInLink(href))}">${escapeHtml(text || 'Picture')}</a>`;
    },
    // A link that does not lead to the web can only be a file on this PC.
    link({ href, tokens }) {
      return WEB.test(href) ? false : `<a data-file="${escapeHtml(nameInLink(href))}">${this.parser.parseInline(tokens)}</a>`;
    },
    // The panel's own heading comes first, so headings in a message start one level down.
    heading({ tokens, depth }) {
      const level = Math.min(6, depth + 2);
      return `<h${level}>${this.parser.parseInline(tokens)}</h${level}>`;
    },
    code({ text, lang }) {
      return `<pre data-lang="${escapeHtml(languageOf(lang))}"><code>${escapeHtml(text)}</code></pre>`;
    },
    checkbox({ checked }) {
      return `<span data-task="${checked ? 'done' : 'open'}"></span> `;
    },
  },
});

const ALLOWED = {
  ALLOWED_TAGS: [
    'p', 'br', 'strong', 'b', 'em', 'i', 'del', 's', 'sub', 'sup', 'kbd', 'code', 'pre', 'blockquote', 'hr', 'span',
    'ul', 'ol', 'li', 'h3', 'h4', 'h5', 'h6', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
  ],
  ALLOWED_ATTR: ['href', 'start', 'align', 'data-lang', 'data-task', 'data-file'],
  ADD_URI_SAFE_ATTR: ['start', 'align', 'data-lang', 'data-task', 'data-file'],
  ALLOWED_URI_REGEXP: /^https?:\/\//i,
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  RETURN_DOM_FRAGMENT: true,
};

function languageOf(lang) {
  return (lang ?? '').trim().split(/\s/)[0].slice(0, 24);
}

const addresses = new WeakMap();

/** The checked http(s) address behind a link made here, or null. */
export function linkAddress(el) {
  return addresses.get(el) ?? null;
}

// No href is left on the page, so a link cannot navigate by any route: click, middle click, drag or key.
function toLink(anchor) {
  let url = null;
  try {
    url = new URL(anchor.getAttribute('href') ?? '');
  } catch {
    // Not an address.
  }
  const safe = url && (url.protocol === 'https:' || url.protocol === 'http:');
  const link = safe ? h('span', { class: 'link', role: 'link', tabindex: 0 }) : h('span', { 'data-file': anchor.getAttribute('data-file') });
  link.append(...anchor.childNodes);
  if (safe) addresses.set(link, url);
  anchor.replaceWith(link);
}

export function codeBlock(text, lang) {
  const code = h('code', null, text);
  const label = h('span', { class: 'code-lang' }, lang);
  const copy = button({ class: 'code-copy' }, 'Copy');
  let timer = 0;
  copy.addEventListener('click', async () => {
    copy.textContent = (await copyText(code.textContent)) ? 'Copied' : 'Could not copy';
    clearTimeout(timer);
    timer = setTimeout(() => (copy.textContent = 'Copy'), 1600);
  });
  return h(
    'div',
    { class: 'code' },
    h('div', { class: 'code-bar' }, label, copy),
    h('pre', { tabindex: 0 }, code),
  );
}

function render(token) {
  if (token.type === 'code') return [codeBlock(token.text, languageOf(token.lang))];
  const piece = DOMPurify.sanitize(markdown.parser([token]), ALLOWED);
  for (const anchor of piece.querySelectorAll('a')) toLink(anchor);
  for (const pre of piece.querySelectorAll('pre')) {
    pre.replaceWith(codeBlock(pre.textContent, pre.getAttribute('data-lang') ?? ''));
  }
  for (const table of piece.querySelectorAll('table')) {
    const frame = h('div', { class: 'table', tabindex: 0 });
    table.replaceWith(frame);
    frame.append(table);
  }
  for (const box of piece.querySelectorAll('[data-task]')) {
    const done = box.getAttribute('data-task') === 'done';
    box.replaceWith(icon(done ? 'boxed' : 'box', 'task'), h('span', { class: 'sr' }, done ? 'Done:' : 'To do:'));
  }
  return [...piece.childNodes];
}

function inlineText(tokens) {
  let text = '';
  for (const token of tokens) {
    if (token.type === 'br') text += ' ';
    else if (token.type === 'image') text += token.text || 'Picture';
    else if (token.type === 'html') text += PLAIN_TAG.test(token.text.trim()) || token.text.startsWith('<!--') ? ' '.repeat(/^<br/i.test(token.text)) : token.text;
    else if (token.type !== 'checkbox') text += token.tokens ? inlineText(token.tokens) : (token.text ?? '');
  }
  return text;
}

function blockTexts(tokens, into) {
  for (const token of tokens) {
    if (token.type === 'code') into.push(token.text);
    else if (token.type === 'list') for (const item of token.items) blockTexts(item.tokens, into);
    else if (token.type === 'blockquote') blockTexts(token.tokens, into);
    else if (token.type === 'table') for (const cell of [token.header, ...token.rows].flat()) into.push(inlineText(cell.tokens));
    else if (token.type === 'html') into.push(inlineText([token]));
    else if (token.tokens) into.push(inlineText(token.tokens));
    else if (token.type === 'text') into.push(token.text);
  }
  return into;
}

/** The words of a message as they look on the page: one string for every paragraph, point, cell or block of code. */
export function textBlocks(text) {
  try {
    return blockTexts(markdown.lexer(text), []);
  } catch {
    return [text];
  }
}

/** A message body. update() keeps every paragraph that has not changed, so streaming only touches the end. */
export function createMarkdown() {
  const el = h('div', { class: 'md' });
  let parts = []; // { raw, type, nodes }

  function update(text) {
    let tokens;
    try {
      tokens = markdown.lexer(text);
    } catch {
      el.replaceChildren(h('p', { class: 'plain' }, text));
      parts = [];
      return;
    }
    tokens = tokens.filter((token) => token.type !== 'space' && token.type !== 'def');

    let same = 0;
    while (same < parts.length && parts[same].raw === tokens[same]?.raw) same++;

    // A code block that is still being written only gets longer: keep the block and its scroll position.
    const growing = parts[same];
    if (growing?.type === 'code' && tokens[same]?.type === 'code' && same === parts.length - 1) {
      growing.nodes[0].querySelector('code').textContent = tokens[same].text;
      growing.nodes[0].querySelector('.code-lang').textContent = languageOf(tokens[same].lang);
      growing.raw = tokens[same].raw;
      same++;
    }

    for (const part of parts.splice(same)) part.nodes.forEach((node) => node.remove());
    for (const token of tokens.slice(same)) {
      const nodes = render(token);
      el.append(...nodes);
      parts.push({ raw: token.raw, type: token.type, nodes });
    }
  }

  return {
    el,
    update,
    /** What can be the name of a file: [{ el, name }]. */
    names: () =>
      [...el.querySelectorAll('[data-file], :not(pre) > code')]
        .filter((node) => !node.parentElement.closest('.link, [data-file]'))
        .map((node) => ({ el: node, name: node.getAttribute('data-file') ?? node.textContent })),
    /** Draws it all again: a link defined at the end can change text far above it. */
    finish(text) {
      if (/^ {0,3}\[[^\]]+\]:/m.test(text)) {
        el.replaceChildren();
        parts = [];
      }
      update(text);
    },
  };
}
