import { processConfirmations } from '../../server/index.js';

export default async function retryConfirmations() {
  await processConfirmations();
  return new Response('Confirmation queue checked.');
}

export const config = { schedule: '*/5 * * * *' };
