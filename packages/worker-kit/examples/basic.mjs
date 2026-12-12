import {
  createEdgeRouter,
  createEdgeCryptoVault,
  jsonResponse,
} from '../src/index.mjs';

const router = createEdgeRouter();
router.get('/api/hello/:name', ({ params }) => jsonResponse({ hello: params.name }));

const resp = await router.handle(new Request('https://edge.agentmine.org/api/hello/world'));
const body = await resp.json();

const vault = createEdgeCryptoVault({ masterSecret: 'demo-edge-master-secret-32-chars!!' });
const encrypted = await vault.encrypt('edge-api-token-value', { aad: 'tenant:demo' });
const decrypted = await vault.decrypt(encrypted, { expectedAad: 'tenant:demo' });

console.log({
  status: resp.status,
  body,
  vaultVersion: encrypted.v,
  decryptedMatches: decrypted === 'edge-api-token-value',
});
