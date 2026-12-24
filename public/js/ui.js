(function (global) {
  'use strict';

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, val] of Object.entries(attrs || {})) {
      if (val === undefined || val === null || val === false) continue;
      if (key === 'className') node.className = String(val);
      else if (key === 'text') node.textContent = String(val);
      else if (key === 'dataset' && typeof val === 'object') {
        for (const [dk, dv] of Object.entries(val)) node.dataset[dk] = String(dv);
      } else if (key.startsWith('on') && typeof val === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), val);
      } else {
        node.setAttribute(key, String(val));
      }
    }
    const list = Array.isArray(children) ? children : [children];
    for (const child of list) {
      if (child === undefined || child === null || child === false) continue;
      node.append(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
    }
    return node;
  }

  function clearEl(node) {
    if (node) node.textContent = '';
  }

  function formatDuration(totalSeconds) {
    const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
  }

  function formatTimestamp(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function formatBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  }

  function ensureToastStack() {
    let stack = document.querySelector('.toast-stack');
    if (!stack) {
      stack = el('div', { className: 'toast-stack', role: 'status', 'aria-live': 'polite' });
      document.body.append(stack);
    }
    return stack;
  }

  function toast(message, type = 'info') {
    const stack = ensureToastStack();
    const item = el('div', { className: `toast toast-${type}`, text: message });
    stack.append(item);
    setTimeout(() => item.remove(), 3800);
  }

  function showAlert(container, message, type = 'error') {
    if (!container) return;
    if (!message) {
      container.className = 'hidden';
      container.textContent = '';
      return;
    }
    container.className = `alert alert-${type}`;
    container.textContent = message;
  }

  function bindSidebarToggle() {
    const btn = document.getElementById('mobile-menu-btn');
    const sidebar = document.querySelector('.sidebar');
    if (!btn || !sidebar) return;
    btn.addEventListener('click', () => sidebar.classList.toggle('open'));
    document.addEventListener('click', (e) => {
      if (
        sidebar.classList.contains('open') &&
        !sidebar.contains(e.target) &&
        !btn.contains(e.target)
      ) {
        sidebar.classList.remove('open');
      }
    });
  }

  function makeEyeIcon(isVisible) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    if (isVisible) {
      // eye-off icon
      const p1 = document.createElementNS(NS, 'path');
      p1.setAttribute('d', 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94');
      const p2 = document.createElementNS(NS, 'path');
      p2.setAttribute('d', 'M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19');
      const p3 = document.createElementNS(NS, 'path');
      p3.setAttribute('d', 'M14.12 14.12a3 3 0 1 1-4.24-4.24');
      const line = document.createElementNS(NS, 'line');
      line.setAttribute('x1', '1');
      line.setAttribute('y1', '1');
      line.setAttribute('x2', '23');
      line.setAttribute('y2', '23');
      svg.append(p1, p2, p3, line);
    } else {
      // eye icon
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z');
      const c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', '12');
      c.setAttribute('cy', '12');
      c.setAttribute('r', '3');
      svg.append(p, c);
    }
    return svg;
  }

  function initPasswordToggles(root = document) {
    const inputs = root.querySelectorAll('input[type="password"]');
    inputs.forEach((input) => {
      if (input.dataset.toggleAttached === 'true') return;
      input.dataset.toggleAttached = 'true';

      const wrapper = el('div', { className: 'password-field' });
      input.parentNode.insertBefore(wrapper, input);
      wrapper.append(input);

      const btn = el('button', {
        type: 'button',
        className: 'password-toggle',
        'aria-label': 'Show password',
        'aria-pressed': 'false',
      });
      btn.append(makeEyeIcon(false));

      btn.addEventListener('click', () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
        btn.setAttribute('aria-pressed', show ? 'true' : 'false');
        clearEl(btn);
        btn.append(makeEyeIcon(show));
      });

      wrapper.append(btn);
    });
  }

  global.RadioUI = {
    el,
    clearEl,
    formatDuration,
    formatTimestamp,
    formatBytes,
    toast,
    showAlert,
    bindSidebarToggle,
    initPasswordToggles,
  };
})(window);
