/**
 * Self-contained vanilla JS injected into preview HTML when `?inspect=1` is
 * active. It only manipulates the preview DOM and never reads Navi secrets,
 * tokens or localStorage.
 */
export const PREVIEW_INSPECT_SCRIPT = `(function () {
  'use strict';
  var script = document.currentScript;
  var slug = script && script.getAttribute('data-slug') ? script.getAttribute('data-slug') : '';
  var rawNaviUrl = script && script.getAttribute('data-navi-url') ? script.getAttribute('data-navi-url') : '';
  var naviBase = '';
  if (rawNaviUrl) {
    try {
      var parsed = new URL(rawNaviUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        naviBase = rawNaviUrl.replace(/\\/+$/, '');
      }
    } catch (err) {
      naviBase = '';
    }
  }

  var enabled = false;
  var selected = null;
  var note = '';
  var hideTimer = null;

  var overlay = document.createElement('div');
  overlay.setAttribute('data-navi-inspect-ui', '1');
  overlay.style.cssText =
    'position:fixed;top:0;left:0;width:0;height:0;display:none;pointer-events:none;' +
    'z-index:2147483640;box-sizing:border-box;border:2px solid #d97757;' +
    'background:rgba(217,119,87,0.14);border-radius:4px;';
  document.documentElement.appendChild(overlay);

  var host = document.createElement('div');
  host.setAttribute('data-navi-inspect-ui', '1');
  host.style.cssText =
    'position:fixed;right:16px;bottom:16px;z-index:2147483647;width:min(360px,calc(100vw - 32px));' +
    'font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;' +
    'color:#221a17;line-height:1.4;';
  document.documentElement.appendChild(host);

  var bar = document.createElement('div');
  bar.setAttribute('data-navi-inspect-ui', '1');
  bar.style.cssText =
    'display:flex;align-items:center;gap:8px;background:#fff8f6;border:1px solid #dbc1b9;' +
    'border-radius:4px;padding:8px 10px;box-shadow:0 2px 10px rgba(34,26,23,0.12);';
  host.appendChild(bar);

  var brand = document.createElement('span');
  brand.textContent = 'Navi';
  brand.style.cssText = 'color:#526077;font-size:10px;letter-spacing:0.12em;text-transform:uppercase;';
  bar.appendChild(brand);

  var toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.textContent = 'Inspect';
  toggle.style.cssText =
    'background:#ffffff;color:#221a17;border:1px solid #dbc1b9;border-radius:4px;' +
    'padding:4px 8px;font:inherit;font-size:11px;cursor:pointer;';
  bar.appendChild(toggle);

  var status = document.createElement('span');
  status.textContent = 'OFF';
  status.style.cssText = 'color:#55433d;font-size:10px;margin-left:auto;';
  bar.appendChild(status);

  var indicator = document.createElement('div');
  indicator.setAttribute('data-navi-inspect-ui', '1');
  indicator.textContent = 'Sin selección';
  indicator.style.cssText =
    'margin-top:6px;padding:5px 8px;background:#ffffff;border:1px solid #dbc1b9;border-radius:4px;' +
    'color:#55433d;font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
  host.appendChild(indicator);

  var panel = document.createElement('div');
  panel.setAttribute('data-navi-inspect-ui', '1');
  panel.style.cssText =
    'display:none;margin-top:6px;padding:10px;background:#ffffff;border:1px solid #dbc1b9;' +
    'border-radius:4px;box-shadow:0 2px 10px rgba(34,26,23,0.12);';
  host.appendChild(panel);

  var preview = document.createElement('pre');
  preview.style.cssText =
    'margin:0 0 8px;padding:8px;max-height:140px;overflow:auto;background:#fff8f6;' +
    'border:1px solid #dbc1b9;border-radius:4px;color:#221a17;font:inherit;font-size:10px;' +
    'white-space:pre-wrap;word-break:break-word;';
  panel.appendChild(preview);

  var noteInput = document.createElement('textarea');
  noteInput.rows = 2;
  noteInput.placeholder = 'Nota opcional sobre el cambio…';
  noteInput.style.cssText =
    'display:block;width:100%;box-sizing:border-box;margin:0 0 8px;padding:6px 8px;' +
    'background:#fff8f6;border:1px solid #dbc1b9;border-radius:4px;color:#221a17;' +
    'font:inherit;font-size:11px;resize:vertical;';
  panel.appendChild(noteInput);

  var actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:8px;align-items:center;';
  panel.appendChild(actions);

  var copyButton = document.createElement('button');
  copyButton.type = 'button';
  copyButton.textContent = 'Copiar';
  copyButton.style.cssText =
    'background:#d97757;color:#ffffff;border:1px solid #d97757;border-radius:4px;' +
    'padding:5px 10px;font:inherit;font-size:11px;cursor:pointer;';
  actions.appendChild(copyButton);

  var sendLink = null;
  if (naviBase) {
    sendLink = document.createElement('a');
    sendLink.textContent = 'Enviar a Navi';
    sendLink.target = '_blank';
    sendLink.rel = 'noopener noreferrer';
    sendLink.href = '#';
    sendLink.style.cssText =
      'background:#ffffff;color:#526077;border:1px solid #526077;border-radius:4px;' +
      'padding:5px 10px;font:inherit;font-size:11px;text-decoration:none;cursor:pointer;';
    actions.appendChild(sendLink);
  }

  function isUiTarget(target) {
    return !!(target && target.closest && target.closest('[data-navi-inspect-ui="1"]'));
  }

  function classesOf(el) {
    var list = [];
    if (!el || !el.classList) return list;
    for (var i = 0; i < el.classList.length && list.length < 6; i++) {
      if (el.classList[i]) list.push(el.classList[i]);
    }
    return list;
  }

  function textOf(el) {
    var raw = el && el.textContent ? el.textContent : '';
    return raw.replace(/\\s+/g, ' ').trim().slice(0, 160);
  }

  function labelOf(el) {
    if (!el || !el.tagName) return '';
    var out = el.tagName.toLowerCase();
    if (el.id) out += '#' + el.id;
    var classes = classesOf(el);
    if (classes.length) out += '.' + classes.join('.');
    return out;
  }

  function selectorOf(el) {
    var tag = el.tagName.toLowerCase();
    if (el.id) return tag + '#' + el.id;
    var classes = classesOf(el).slice(0, 2);
    if (classes.length) return tag + '.' + classes.join('.');
    var parent = el.parentElement;
    if (parent) {
      var sameTag = [];
      for (var i = 0; i < parent.children.length; i++) {
        if (parent.children[i].tagName === el.tagName) sameTag.push(parent.children[i]);
      }
      if (sameTag.length > 1) {
        return tag + ':nth-of-type(' + (sameTag.indexOf(el) + 1) + ')';
      }
    }
    return tag;
  }

  function ancestorsOf(el) {
    var list = [];
    var current = el.parentElement;
    var depth = 0;
    while (current && depth < 4) {
      var name = current.tagName.toLowerCase();
      if (current.id) name += '#' + current.id;
      var classes = classesOf(current).slice(0, 2);
      if (classes.length) name += '.' + classes.join('.');
      list.unshift(name);
      current = current.parentElement;
      depth++;
    }
    return list.join(' > ');
  }

  function buildBlock(el) {
    return [
      '[UI feedback \\u00b7 ' + slug + ']',
      'P\\u00e1gina: ' + location.pathname,
      'Elemento: ' + labelOf(el),
      'Selector: ' + selectorOf(el),
      'Texto: "' + textOf(el) + '"',
      'Ancestros: ' + ancestorsOf(el),
      'Cambio: ' + note,
    ].join('\\n');
  }

  function currentBlock() {
    return selected ? buildBlock(selected) : '';
  }

  function refreshPanel() {
    var block = currentBlock();
    preview.textContent = block;
    if (sendLink && selected) {
      sendLink.href =
        naviBase +
        '/chat?draft=' +
        encodeURIComponent(block) +
        '&slug=' +
        encodeURIComponent(slug);
    }
    indicator.textContent = selected ? labelOf(selected) : 'Sin selección';
    panel.style.display = enabled && selected ? 'block' : 'none';
  }

  function positionOverlay(el) {
    var rect = el.getBoundingClientRect();
    overlay.style.display = 'block';
    overlay.style.left = rect.left + 'px';
    overlay.style.top = rect.top + 'px';
    overlay.style.width = rect.width + 'px';
    overlay.style.height = rect.height + 'px';
  }

  function selectElement(el) {
    selected = el;
    positionOverlay(el);
    refreshPanel();
  }

  function setEnabled(next) {
    enabled = next;
    status.textContent = enabled ? 'ON' : 'OFF';
    toggle.style.background = enabled ? '#d97757' : '#ffffff';
    toggle.style.color = enabled ? '#ffffff' : '#221a17';
    toggle.style.borderColor = enabled ? '#d97757' : '#dbc1b9';
    if (!enabled) {
      overlay.style.display = 'none';
    } else if (selected) {
      positionOverlay(selected);
    }
    refreshPanel();
  }

  function fallbackCopy(text) {
    try {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    } catch (err) {
      // Clipboard fallback is best effort.
    }
  }

  function copyCurrent() {
    var block = currentBlock();
    if (!block) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(block).catch(function () {
        fallbackCopy(block);
      });
    } else {
      fallbackCopy(block);
    }
    copyButton.textContent = 'Copiado';
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(function () {
      copyButton.textContent = 'Copiar';
    }, 1200);
  }

  toggle.addEventListener('click', function () {
    setEnabled(!enabled);
  });

  noteInput.addEventListener('input', function () {
    note = noteInput.value;
    refreshPanel();
  });

  copyButton.addEventListener('click', copyCurrent);

  if (sendLink) {
    sendLink.addEventListener('click', function (event) {
      if (!selected) {
        event.preventDefault();
        return;
      }
      var block = buildBlock(selected);
      sendLink.href =
        naviBase +
        '/chat?draft=' +
        encodeURIComponent(block) +
        '&slug=' +
        encodeURIComponent(slug);
    });
  }

  document.addEventListener(
    'pointermove',
    function (event) {
      if (!enabled) return;
      var target = event.target;
      if (!target || target.nodeType !== 1 || isUiTarget(target)) return;
      positionOverlay(target);
    },
    true,
  );

  document.addEventListener(
    'click',
    function (event) {
      if (!enabled) return;
      var target = event.target;
      if (!target || target.nodeType !== 1 || isUiTarget(target)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      selectElement(target);
      refreshPanel();
    },
    true,
  );

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && enabled) {
      setEnabled(false);
    }
  });

  setEnabled(false);
})();`;
