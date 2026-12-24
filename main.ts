// Entrypoint required by the bounty: copies PREDICTED.json to /output/.
// Runs under Node 22 (type stripping) with no dependencies.
import { copyFileSync, mkdirSync } from 'node:fs';

mkdirSync('/output', { recursive: true });
copyFileSync(new URL('./PREDICTED.json', import.meta.url), '/output/PREDICTED.json');
console.log('PREDICTED.json copied to /output/');
