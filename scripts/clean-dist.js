const fs = require('node:fs');
const path = require('node:path');

const outputDir = path.resolve(__dirname, '../dist');
const enginePattern = /^(?:lib)?query[_-]engine-.+\.(?:dll\.node|so\.node|dylib\.node|exe)$/i;

function clean(directory) {
  if (!fs.existsSync(directory)) return;

  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      clean(entryPath);
      if (fs.readdirSync(entryPath).length === 0) fs.rmdirSync(entryPath);
    } else if (!enginePattern.test(entry.name)) {
      fs.rmSync(entryPath, { force: true });
    }
  }
}

clean(outputDir);
