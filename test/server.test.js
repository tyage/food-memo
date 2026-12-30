import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createAppServer } from '../server.js';

function rawRequest(port, reqPath, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          text: Buffer.concat(chunks).toString('utf8')
        });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

describe('HTTP server routes and security boundaries', () => {
  let server;
  let port;

  before(async () => {
    server = createAppServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('serves /api/status with approvalRequired flag', async () => {
    const res = await rawRequest(port, '/api/status');
    assert.equal(res.status, 200);
    const data = JSON.parse(res.text);
    assert.equal(data.approvalRequired, true);
    assert.equal(typeof data.visionEnabled, 'boolean');
  });

  it('rejects unauthenticated requests to protected API endpoints with 401', async () => {
    const me = await rawRequest(port, '/api/me');
    assert.equal(me.status, 401);

    const barcode = await rawRequest(port, '/api/barcode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '4589749924052' })
    });
    assert.equal(barcode.status, 401);

    const analyze = await rawRequest(port, '/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: 'abc' })
    });
    assert.equal(analyze.status, 401);

    const parseMeal = await rawRequest(port, '/api/parse-meal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '納豆ごはん' })
    });
    assert.equal(parseMeal.status, 401);

    const suggestAddons = await rawRequest(port, '/api/suggest-addons', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dishes: [{ name: '白米', baseNutrients: { calories: 234 } }] })
    });
    assert.equal(suggestAddons.status, 401);
  });

  it('serves index.html at / and blocks non-public or traversal paths', async () => {
    const home = await rawRequest(port, '/');
    assert.equal(home.status, 200);
    assert.match(home.headers['content-type'], /text\/html/);
    assert.match(home.text, /スプーン/);

    const shared = await rawRequest(port, '/shared/nutritionData.js');
    assert.equal(shared.status, 404);

    const normalizedTraversal = await rawRequest(port, '/%2e%2e/package.json');
    assert.equal(normalizedTraversal.status, 404);

    const encodedTraversal = await rawRequest(port, '/%2e%2e%2fpackage.json');
    assert.equal(encodedTraversal.status, 403);

    const badUri = await rawRequest(port, '/%E0%A4%A');
    assert.equal(badUri.status, 400);
  });
});
