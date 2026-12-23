(function (global) {
  'use strict';

  async function request(path, options = {}) {
    const headers = new Headers(options.headers || {});
    let body = options.body;

    if (body && !(body instanceof FormData) && typeof body === 'object') {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(body);
    }

    const res = await fetch(path, {
      ...options,
      headers,
      body,
      credentials: 'include',
    });

    let payload = null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      payload = await res.json();
    }

    if (!res.ok || (payload && payload.ok === false)) {
      const errMsg =
        payload?.error?.message || `Request failed with status ${res.status}`;
      const err = new Error(errMsg);
      err.status = res.status;
      err.code = payload?.error?.code || 'REQUEST_ERROR';
      err.details = payload?.error?.details;
      throw err;
    }

    return payload ? payload.data : null;
  }

  global.RadioAPI = {
    get: (path) => request(path, { method: 'GET' }),
    post: (path, body) => request(path, { method: 'POST', body }),
    put: (path, body) => request(path, { method: 'PUT', body }),
    patch: (path, body) => request(path, { method: 'PATCH', body }),
    del: (path) => request(path, { method: 'DELETE' }),
    request,
  };
})(window);
