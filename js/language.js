(function () {
  'use strict';
  const button = document.getElementById('language-toggle');
  const attributes = ['title', 'aria-label', 'placeholder', 'aria-valuetext'];
  const originals = new WeakMap();
  let german = true;
  try { german = localStorage.getItem('z5-language') !== 'en'; } catch (e) {}

  function translate(node, field) {
    const current = field ? node.getAttribute(field) : node.data;
    if (!current) return;
    const saved = originals.get(node) || {};
    const previous = saved[field];
    const source = previous && current === previous.output ? previous.source : current;
    let output = source;
    if (german) {
      // Reuse the same translation across addresses, counters and timing values.
      const values = [];
      const key = source.trim().replace(/\s+/g, ' ').replace(/0x[\da-fA-F_]+|\d+|#/g, value => {
        values.push(value);
        return '#';
      });
      const template = Z5.de[key];
      if (typeof template === 'string') {
        let i = 0;
        output = source.replace(/\S[\s\S]*\S|\S/, () => template.replace(/#/g, () => values[i++]));
      }
    }
    if (output === current) return;
    saved[field] = { source, output };
    originals.set(node, saved);
    if (field) node.setAttribute(field, output);
    else node.data = output;
  }

  function visit(node) {
    if (node.nodeType === 3) return translate(node, '');
    if (node.nodeType !== 1 || node === button || node.matches('script,style,code,blockquote,noscript')) return;
    attributes.forEach(field => translate(node, field));
    node.childNodes.forEach(visit);
  }

  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.target.closest?.('code,blockquote,script,style,#language-toggle')) continue;
      if (record.type === 'attributes') translate(record.target, record.attributeName);
      else if (record.type === 'characterData') visit(record.target);
      else record.addedNodes.forEach(visit);
    }
    observer.takeRecords();
  });

  function apply() {
    observer.disconnect();
    document.documentElement.lang = german ? 'de' : 'en';
    button.lang = german ? 'en' : 'de';
    button.textContent = german ? 'English' : 'Deutsch';
    visit(document.documentElement);
    if (german) observer.observe(document.documentElement, {
      subtree: true, childList: true, characterData: true, attributeFilter: attributes
    });
  }
  button.addEventListener('click', () => {
    german = !german;
    try { localStorage.setItem('z5-language', german ? 'de' : 'en'); } catch (e) {}
    apply();
  });
  apply();
})();
