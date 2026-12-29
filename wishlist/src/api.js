const baseUrl = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '');

export async function callFunction(name, data) {
  const response = await fetch(`${baseUrl}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.error) {
    throw new Error(body?.error || 'Something went wrong. Please try again.');
  }
  if (!body?.ok) throw new Error('Unexpected response from the server.');
  return body;
}
