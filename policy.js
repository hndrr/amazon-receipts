// 同梱の文書をオフラインで表示する。見出し・段落・HTTPSリンクだけに対応。
const main = document.querySelector('main');
const file = location.search === '?terms' ? 'TERMS.md' : 'PRIVACY.md';
fetch(file).then(res => res.text()).then(text => {
  for (const block of text.trim().split(/\n\n+/)) {
    const el = document.createElement(block.startsWith('# ') ? 'h1' : block.startsWith('## ') ? 'h2' : 'p');
    const line = block.replace(/^#{1,2} /, '');
    let start = 0;
    for (const m of line.matchAll(/\[([^\]]+)\]\((https:\/\/[^)]+)\)/g)) {
      const link = document.createElement('a');
      link.href = m[2];
      link.textContent = m[1];
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      el.append(line.slice(start, m.index), link);
      start = m.index + m[0].length;
    }
    el.append(line.slice(start));
    if (el.tagName === 'H1') document.title = el.textContent;
    main.append(el);
  }
});
