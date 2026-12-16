// Small, safe Markdown → HTML renderer (escapes everything first; supports headings, lists,
// task lists, bold/italic/code, links, quotes, rules, and simple tables).
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function inline(s) {
  s = esc(s);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/__([^_]+)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>').replace(/(^|\W)_([^_\s][^_]*)_(?=\W|$)/g, '$1<em>$2</em>');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  s = s.replace(/(^|\s)(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  return s;
}

export function renderMarkdown(md = '') {
  const lines = md.replace(/\r/g, '').split('\n');
  const out = [];
  const stack = []; // open lists: {type, indent}
  let para = [];
  const flushPara = () => { if (para.length) { out.push('<p>' + para.map(inline).join('<br>') + '</p>'); para = []; } };
  const closeLists = (indent = -1) => { while (stack.length && stack[stack.length - 1].indent > indent) out.push(`</li></${stack.pop().type}>`); };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.replace(/\t/g, '  ');
    if (!line.trim()) { flushPara(); closeLists(); continue; }
    let m;
    if ((m = /^(#{1,4})\s+(.*)$/.exec(line))) { flushPara(); closeLists(); const n = m[1].length + 1; out.push(`<h${n}>${inline(m[2])}</h${n}>`); continue; }
    if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line)) { flushPara(); closeLists(); out.push('<hr>'); continue; }
    if ((m = /^>\s?(.*)$/.exec(line))) { flushPara(); closeLists(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
    if (/^\|.*\|\s*$/.test(line) && /^\|?\s*:?-+/.test(lines[i + 1] || '')) {
      flushPara(); closeLists();
      const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
      let html = '<table><thead><tr>' + cells(line).map(c => `<th>${c}</th>`).join('') + '</tr></thead><tbody>';
      i += 2;
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) { html += '<tr>' + cells(lines[i]).map(c => `<td>${c}</td>`).join('') + '</tr>'; i++; }
      i--; out.push(html + '</tbody></table>'); continue;
    }
    if ((m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line))) {
      flushPara();
      const indent = m[1].length, type = /\d/.test(m[2]) ? 'ol' : 'ul';
      let text = m[3], cls = '';
      const task = /^\[( |x|X)\]\s+(.*)$/.exec(text);
      if (task) { cls = ' class="task"'; text = `<input type="checkbox" disabled${task[1] !== ' ' ? ' checked' : ''}> ${inline(task[2])}`; } else text = inline(text);
      const top = stack[stack.length - 1];
      if (!top || indent > top.indent) { out.push(`<${type}>`); stack.push({ type, indent }); out.push(`<li${cls}>${text}`); }
      else { closeLists(indent); const t2 = stack[stack.length - 1]; if (t2 && t2.type !== type && t2.indent === indent) { out.push(`</li></${stack.pop().type}><${type}>`); stack.push({ type, indent }); out.push(`<li${cls}>${text}`); } else if (!t2) { out.push(`<${type}>`); stack.push({ type, indent }); out.push(`<li${cls}>${text}`); } else out.push(`</li><li${cls}>${text}`); }
      continue;
    }
    closeLists();
    para.push(line.trim());
  }
  flushPara(); closeLists();
  return out.join('\n');
}

// Plain text for clipboard/email.
export function markdownToText(md = '') {
  return md.replace(/^#{1,4}\s+/gm, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/^\s*[-*+]\s+\[( |x)\]\s+/gm, m => m.includes('x') ? '☑ ' : '☐ ').replace(/^(\s*)[-*+]\s+/gm, '$1• ');
}
