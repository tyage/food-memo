import { auth } from './firebase.js';

async function requestJson(
  path,
  { method = 'GET', body, authRequired = false, forceRefreshToken = false } = {}
) {
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (authRequired) {
    const user = auth.currentUser;
    if (!user) return { ok: false, status: 401, data: { error: 'ログインが必要です' } };
    const idToken = await user.getIdToken(forceRefreshToken);
    headers.Authorization = `Bearer ${idToken}`;
  }

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

export function fetchServerStatus() {
  return requestJson('/api/status');
}

export function fetchCurrentAccess() {
  return requestJson('/api/me', { authRequired: true, forceRefreshToken: true });
}

export function analyzeMealImage(payload) {
  return requestJson('/api/analyze', { method: 'POST', body: payload, authRequired: true });
}

export function parseMealTextApi(payload) {
  return requestJson('/api/parse-meal', { method: 'POST', body: payload, authRequired: true });
}

export function suggestAddonsApi(payload) {
  return requestJson('/api/suggest-addons', { method: 'POST', body: payload, authRequired: true });
}

export function lookupBarcodeApi(barcode) {
  return requestJson('/api/barcode', { method: 'POST', body: { barcode }, authRequired: true });
}
