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

  global.RadioUI = {
    el,
    clearEl,
    formatDuration,
    formatTimestamp,
    formatBytes,
    toast,
    showAlert,
    bindSidebarToggle,
  };
})(window);
