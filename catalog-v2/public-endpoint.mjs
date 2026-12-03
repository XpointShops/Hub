/** Cross-site public requests require an explicitly configured exact API origin. */
export function isApprovedPublicEndpoint(endpoint, pageOrigin, approvedApiOrigin = null) {
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return false;
  const localHttp = endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
  if (endpoint.protocol !== 'https:' && !localHttp) return false;
  return endpoint.origin === pageOrigin || endpoint.protocol === 'https:' && endpoint.origin === approvedApiOrigin;
}
