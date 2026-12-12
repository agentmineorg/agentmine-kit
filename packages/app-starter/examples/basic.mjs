import { buildFrameworkAppFiles, slugifyAppName } from '../src/index.mjs';

const slug = slugifyAppName('Customer Feedback Tracker');
const files = buildFrameworkAppFiles({
  slug,
  title: 'Feedback Tracker',
  port: 4399,
});

console.log({
  slug,
  generatedFiles: Object.keys(files),
  serverLines: files['src/server.mjs'].split('\n').length,
});
