import { base, ext } from './safety';

// Only filenames select a grammar. Keep pages independent: jumping to the end
// must not scan earlier pages or require a syntactically complete document.
const groups = {
  json: 'json jsonl ndjson jsonc json5',
  python: 'py pyw',
  shell: 'sh bash zsh',
  powershell: 'ps1',
  batch: 'bat cmd',
  html: 'html htm vue svelte',
  xml: 'xml xsd xsl',
  js: 'js cjs mjs jsx ts tsx',
  css: 'css scss sass less',
  config: 'toml ini cfg conf config properties env',
  yaml: 'yaml yml',
  sql: 'sql',
  clike: 'c cpp cc cxx h hpp cs java kt kts swift scala go rs dart gradle',
  ruby: 'rb',
  php: 'php',
  lua: 'lua',
  r: 'r',
  graphql: 'graphql',
  diff: 'diff patch',
  docker: 'dockerfile',
} as const;
type Language = keyof typeof groups;
const extensions = new Map<string, Language>();
for (const key of Object.keys(groups) as Language[])
  for (const suffix of groups[key].split(' ')) extensions.set(suffix, key);

export function language(path: string) {
  const name = base(path).toLowerCase();
  if (name === 'dockerfile') return 'docker';
  if (name === 'makefile' || name === 'gnumakefile') return 'shell';
  if (name === 'rakefile' || name === 'gemfile') return 'ruby';
  if (name === 'bashrc' || name === 'zshrc' || name === 'profile') return 'shell';
  if (name === 'requirements.txt') return 'config';
  return extensions.get(ext(path));
}

const words = (text: string) => new Set(text.split(' '));
const common = words(
  'as async await break case catch class const continue default do else enum export extends finally for from function if import in interface let new private protected public return static super switch this throw try typeof var void while yield',
);
const extra: Partial<Record<Language, Set<string>>> = {
  js: words(
    'abstract declare delete implements instanceof keyof namespace of readonly type satisfies get set constructor string boolean number unknown any never',
  ),
  clike: words(
    'auto bool boolean byte char double extern final float fn fun func go impl include int long match mod mut namespace override package pub range short signed sizeof string struct template trait type typedef union unsigned use using val virtual volatile where',
  ),
  python: words(
    'and as assert async await break class continue def del elif else except finally for from global if import in is lambda match case nonlocal not or pass raise return try while with yield',
  ),
  shell: words(
    'case do done elif else esac exit export fi for function if in local readonly set then until while',
  ),
  batch: words('call do echo else endlocal exit for goto if pause set setlocal start'),
  powershell: words(
    'begin break catch continue do else elseif end exit filter finally for foreach function if in param process return switch throw trap try until while',
  ),
  sql: words(
    'all alter and as asc avg begin between by case cast check column commit count create database default delete desc distinct drop else end exists foreign from full group having in index inner insert into is join key left like limit max min not offset on or order outer primary references right rollback select set sum table then union unique update values view when where with',
  ),
  ruby: words(
    'alias and begin break case class def do else elsif end ensure for if in module next not or require rescue return then unless until when while yield',
  ),
  lua: words('and break do else elseif end for function if in local not or repeat return then until while'),
  r: words('break else for function if in next repeat while'),
  graphql: words(
    'enum extend fragment input interface mutation on query scalar schema subscription type union',
  ),
  docker: words(
    'add arg cmd copy entrypoint env expose from healthcheck label onbuild run shell stopsignal user volume workdir',
  ),
};
const builtins = words(
  'print input len int str bool dict list set tuple enumerate range zip open sum sorted map filter isinstance float object bytes self echo printf test cd read source grep cat sed awk find mkdir rm mv cp curl git bash sh python python3 node npm pwd write-host',
);
const cFamily = words('js clike php');
const hash = words('yaml config python shell ruby powershell r graphql docker php');
const slash = words('js clike php css json');
const literals = words('true false null nil undefined none nan infinity yes no on off');
type Tone =
  | 'comment'
  | 'key'
  | 'string'
  | 'keyword'
  | 'number'
  | 'tag'
  | 'function'
  | 'variable'
  | 'literal';
type Mark = (start: number, end: number, tone: Tone) => void;

// Sticky matches, bounded scans and literal slices only. Never pass source to
// the DOM parser, a language runtime, a generated regexp or a plugin hook.
function quoted(s: string, i: number, delimiter: string, multiline = false) {
  let j = i + delimiter.length;
  while (j < s.length) {
    if (s.startsWith(delimiter, j)) return j + delimiter.length;
    if (!multiline && (s[j] === '\r' || s[j] === '\n')) break;
    j += s[j] === '\\' ? 2 : 1;
  }
  return Math.min(j, s.length);
}
function until(s: string, i: number, close: string) {
  const at = s.indexOf(close, i);
  return at < 0 ? s.length : at + close.length;
}
function tokens(text: string, lang: Language, mark: Mark, continuation = false) {
  if (lang === 'html' || lang === 'xml') return markup(text, lang, mark, continuation);
  if (lang === 'diff') {
    for (const m of text.matchAll(/^[+@-][^\r\n]*/gm))
      mark(m.index!, m.index! + m[0].length, m[0][0] === '+' ? 'string' : m[0][0] === '-' ? 'tag' : 'key');
    return;
  }
  const config = lang === 'yaml' || lang === 'config',
    shell = lang === 'shell' || lang === 'powershell';
  const word =
    config || shell || lang === 'css' ? /[\p{L}_][\p{L}\p{M}\d_-]*/uy : /[\p{L}_][\p{L}\p{M}\d_]*/uy;
  const number = /0[xX][0-9a-fA-F]+|0[bB][01]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const variable = /\$(?:\{[^}\r\n$]*\}|[\w@#?*!$-]+)/y;
  const color = /#[a-f\d]{3,8}\b/iy;
  const line = /[^\r\n]*/y;
  const match = (re: RegExp, i: number) => {
    re.lastIndex = i;
    return re.exec(text)?.[0];
  };
  function after(end: number) {
    while (text[end] === ' ' || text[end] === '\t') ++end;
    return text[end];
  }
  for (let i = 0; i < text.length; ) {
    const start = i,
      c = text[i],
      next = text[i + 1];
    let value: string | undefined, tone: Tone | undefined;
    if (
      (c === '#' && hash.has(lang)) ||
      (c === ';' && lang === 'config') ||
      (c === '/' && next === '/' && slash.has(lang)) ||
      (c === '-' && next === '-' && (lang === 'sql' || lang === 'lua'))
    ) {
      i += match(line, i)!.length;
      tone = 'comment';
    } else if (c === '/' && next === '*' && (slash.has(lang) || lang === 'sql')) {
      i = until(text, i + 2, '*/');
      tone = 'comment';
    } else if (c === '"' || c === "'" || c === '`') {
      const triple = lang === 'python' && text.startsWith(c.repeat(3), i);
      i = quoted(text, i, triple ? c.repeat(3) : c, triple || c === '`');
      tone =
        (lang === 'json' || lang === 'js' || config) && (after(i) === ':' || (config && after(i) === '='))
          ? 'key'
          : 'string';
    } else if (c === '$' && (shell || lang === 'php' || lang === 'css') && (value = match(variable, i))) {
      i += value.length;
      tone = 'variable';
    } else if (c === '#' && lang === 'css' && (value = match(color, i))) {
      i += value.length;
      tone = 'number';
    } else if ((value = match(number, i))) {
      i += value.length;
      tone = 'number';
    } else if ((value = match(word, i))) {
      i += value.length;
      const lower = value.toLowerCase(),
        following = after(i);
      if (
        ((config || lang === 'json' || lang === 'css' || lang === 'js') && following === ':') ||
        ((config || shell) && following === '=')
      )
        tone = 'key';
      else if (literals.has(lower) && (!['on', 'off', 'yes', 'no'].includes(lower) || config))
        tone = 'literal';
      else if (
        (cFamily.has(lang) && common.has(value)) ||
        extra[lang]?.has(['sql', 'batch', 'powershell', 'docker'].includes(lang) ? lower : value)
      )
        tone = 'keyword';
      else if (
        following === '(' ||
        ((shell || lang === 'python' || lang === 'ruby' || lang === 'lua') && builtins.has(lower))
      )
        tone = 'function';
      else if (lang === 'css' && (text[start - 1] === '.' || text[start - 1] === '#' || following === '{'))
        tone = 'tag';
    } else ++i;
    if (tone) mark(start, i, tone);
  }
}

// Parse the surface shape of a tag, including quoted >. Script and style
// bodies are still ordinary text; only their colour rules change.
function markup(text: string, lang: 'html' | 'xml', mark: Mark, continuation: boolean) {
  const tag = /<(\/?)([a-zA-Z_!?][\w.:!?-]*)/y,
    attr = /[^\s"'=<>/]+/y;
  let i = 0;
  // A closing tag before any opening script/style can identify the tail of
  // an embedded language without reading the preceding page.
  if (continuation && lang === 'html') {
    const first = /<(\/?)(script|style)\b/i.exec(text);
    if (first?.[1]) {
      i = first.index;
      tokens(text.slice(0, i), first[2].toLowerCase() === 'script' ? 'js' : 'css', mark);
    }
  }
  while (i < text.length) {
    i = text.indexOf('<', i);
    if (i < 0) break;
    if (text.startsWith('<!--', i)) {
      const end = until(text, i + 4, '-->');
      mark(i, end, 'comment');
      i = end;
      continue;
    }
    tag.lastIndex = i;
    const found = tag.exec(text);
    if (!found) {
      ++i;
      continue;
    }
    mark(i, tag.lastIndex, 'tag');
    i = tag.lastIndex;
    let assigned = false;
    while (i < text.length && text[i] !== '>' && text[i] !== '<') {
      const c = text[i];
      if (c === '"' || c === "'") {
        const end = quoted(text, i, c, true);
        mark(i, end, 'string');
        i = end;
        assigned = false;
        continue;
      }
      attr.lastIndex = i;
      if (attr.test(text)) {
        mark(i, attr.lastIndex, assigned ? 'string' : 'key');
        i = attr.lastIndex;
        assigned = false;
      } else {
        if (c === '=') assigned = true;
        ++i;
      }
    }
    if (text[i] !== '>') continue;
    mark(i, i + 1, 'tag');
    ++i;
    const name = found[2].toLowerCase();
    if (lang === 'html' && !found[1] && (name === 'script' || name === 'style') && text[i - 2] !== '/') {
      const close = name === 'script' ? /<\/script\b/gi : /<\/style\b/gi;
      close.lastIndex = i;
      const end = close.exec(text)?.index ?? text.length;
      const from = i;
      tokens(text.slice(i, end), name === 'script' ? 'js' : 'css', (a, b, t) =>
        mark(from + a, from + b, t),
      );
      i = end;
    }
  }
}

export const liveLimit = 128000;
export function paintCode(pre: HTMLElement, path: string, text: string, continuation = false) {
  const lang = language(path);
  if (lang && text && text.length <= liveLimit) {
    try {
      const doc = pre.ownerDocument,
        fragment = doc.createDocumentFragment();
      // Keep colouring across the page even on very dense/minified inputs.
      // Start and end positions fit in this page. Never retain earlier pages.
      const marks: { from: number; to: number; tone: Tone }[] = [];
      tokens(text, lang, (from, to, tone) => marks.push({ from, to, tone }), continuation);
      const count = Math.min(marks.length, 6000);
      let pos = 0;
      for (let k = 0; k < count; ++k) {
        const { from, to, tone } = marks[Math.floor((k * marks.length) / count)];
        if (from > pos) fragment.append(text.slice(pos, from));
        const span = doc.createElement('span');
        span.className = 'qf-syn-' + tone;
        span.textContent = text.slice(from, to);
        fragment.append(span);
        pos = to;
      }
      if (pos < text.length) fragment.append(text.slice(pos));
      if (count && fragment.textContent === text) {
        pre.replaceChildren(fragment);
        return true;
      }
    } catch {
      /* Syntax decoration is optional; never lose the readable page. */
    }
  }
  pre.textContent = text;
  return false;
}
