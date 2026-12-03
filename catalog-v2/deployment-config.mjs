/** Public build inputs only; never credentials or a request/query-selected endpoint. */
export function deploymentConfig(apiBaseUrl = '/api/v1', publicBasePath = '/') {
  if (typeof publicBasePath !== 'string' || !/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(publicBasePath)) throw new TypeError('Invalid public base path');
  if (apiBaseUrl === '/api/v1') return { apiBaseUrl, publicBasePath, approvedApiOrigin: null, adminHref: '/admin/#/branches' };
  const api = new URL(apiBaseUrl);
  if (api.protocol !== 'https:' || api.username || api.password || api.search || api.hash || api.pathname !== '/api/v1' || api.href !== apiBaseUrl) throw new TypeError('An exact HTTPS API /api/v1 URL is required');
  return { apiBaseUrl, publicBasePath, approvedApiOrigin: api.origin, adminHref: api.origin + '/admin/#/branches' };
}
