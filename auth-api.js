async function authApiRequest(endpoint, options = {}) {
  const requestOptions = {
    method: options.method || (options.body ? 'POST' : 'GET'),
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  };
  if (options.body !== undefined) {
    requestOptions.headers['Content-Type'] = 'application/json';
    requestOptions.body = JSON.stringify(options.body);
  }

  let response;
  try {
    response = await fetch(endpoint, requestOptions);
  } catch {
    throw new Error('Cannot reach the authentication server. Run `npm start` in the project folder and open http://localhost:3000.');
  }

  if (response.status === 405) {
    throw new Error('This page is on a static server such as Live Server. Run `npm start` and open http://localhost:3000.');
  }

  const responseText = await response.text();
  let result = {};
  if (responseText) {
    try {
      result = JSON.parse(responseText);
    } catch {
      const responseProblem = response.status === 403
        ? `was blocked with HTTP 403`
        : `returned a non-JSON response (HTTP ${response.status})`;
      throw new Error(`Authentication endpoint ${endpoint} ${responseProblem}. Reload the app at http://localhost:3000 and check that a proxy or browser extension is not blocking the request.`);
    }
  }
  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    if (response.status === 404 && !contentType.includes('application/json')) {
      throw new Error('This page is on a static server such as Live Server. Run `npm start` and open http://localhost:3000.');
    }
    throw new Error(result.error || `Authentication request failed with HTTP ${response.status}.`);
  }
  return result;
}
