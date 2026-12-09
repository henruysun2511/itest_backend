const fs = require('node:fs');
const path = require('node:path');

const sourceDir = path.resolve(__dirname, '../src/generated/prisma');
const outputDir = path.resolve(__dirname, '../dist/generated/prisma');
const enginePattern = /^(?:lib)?query[_-]engine-.+\.(?:dll\.node|so\.node|dylib\.node|exe)$/i;
const engines = fs.readdirSync(sourceDir).filter((name) => enginePattern.test(name));

if (engines.length === 0) {
  throw new Error(`No generated Prisma query engine found in ${sourceDir}. Run prisma generate before building.`);
}

fs.mkdirSync(outputDir, { recursive: true });
for (const engine of engines) {
  const source = path.join(sourceDir, engine);
  const destination = path.join(outputDir, engine);
  if (fs.existsSync(destination) && fs.statSync(source).size === fs.statSync(destination).size) continue;
  fs.copyFileSync(source, destination);
}

console.log(`Prisma query engine ready: ${engines.join(', ')}`);
