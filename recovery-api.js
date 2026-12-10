async function recoveryApiRequest(endpoint, payload) {
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error('Cannot reach the recovery server. Run `npm start` in the project folder, then open http://localhost:3000.');
  }

  if (response.status === 405) {
    throw new Error('This page is on a static server (such as Live Server), which cannot handle password recovery. Run `npm start` and open http://localhost:3000.');
  }

  const responseText = await response.text();
  let result = {};
  if (responseText) {
    try {
      result = JSON.parse(responseText);
    } catch {
      if (response.status === 429) {
        throw new Error('Too many password recovery requests. Wait 15 minutes before trying again.');
      }
      if (response.status === 404) {
        throw new Error('This page is on a static server (such as Live Server), which cannot handle password recovery. Run `npm start` and open http://localhost:3000.');
      }
      throw new Error(`The recovery server returned an unexpected response (HTTP ${response.status}). Try again later.`);
    }
  }
  if (!response.ok) {
    throw new Error(result.error || (response.status === 429
      ? 'Too many password recovery requests. Wait 15 minutes before trying again.'
      : `The recovery API returned HTTP ${response.status}.`));
  }
  return result;
}
