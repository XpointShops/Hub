import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deploymentConfig } from '../deployment-config.mjs';
import { isApprovedPublicEndpoint } from '../public-endpoint.mjs';
test('split deployment: only exact HTTPS API and normalized Pages paths are build inputs', () => {
  assert.deepEqual(deploymentConfig(), { apiBaseUrl: '/api/v1', publicBasePath: '/', approvedApiOrigin: null, adminHref: '/admin/#/branches' });
  assert.equal(deploymentConfig('https://api.example.test/api/v1', '/xpoint-catalog/').approvedApiOrigin, 'https://api.example.test');
  for (const url of ['http://api.example.test/api/v1', 'https://user:secret@api.example.test/api/v1', 'https://api.example.test/api/v1?x=1', 'https://api.example.test/api/v1#x', 'https://api.example.test/api/v1/', '//api.example.test/api/v1']) assert.throws(() => deploymentConfig(url));
  for (const path of ['//evil/', '/a/../', '/a%2fb/', '/xpoint-catalog', '/"/']) assert.throws(() => deploymentConfig('/api/v1', path));
});
test('cross-site public requests require exact approved origin; no wildcard, credentials or insecure API', () => {
  const page = 'https://jitxpoint-hub.github.io', origin = 'https://api.example.test';
  assert.equal(isApprovedPublicEndpoint(new URL(origin + '/api/v1'), page), false);
  assert.equal(isApprovedPublicEndpoint(new URL(origin + '/api/v1'), page, origin), true);
  for (const url of ['https://evil.example/api/v1', 'https://api.example.test.evil/api/v1', 'http://api.example.test/api/v1', 'https://user:secret@api.example.test/api/v1']) assert.equal(isApprovedPublicEndpoint(new URL(url), page, origin), false);
});
