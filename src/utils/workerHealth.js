export function classifyWorkerHealthRequest(request) {
  const pathname = new URL(request.url).pathname;
  return {
    isLivenessProbe: request.method === 'GET' && (pathname === '/' || pathname === '/api/health'),
    isDatabaseReadinessProbe: request.method === 'GET' && pathname === '/api/health/db',
  };
}

export function databaseUnavailableResponse() {
  return Response.json({
    ok: false,
    databaseConnected: false,
    schoolSchemaReady: false,
    domainRoutingReady: false,
    reportCardFeesReady: false,
    domainTableAccessible: false,
  }, { status: 503 });
}
