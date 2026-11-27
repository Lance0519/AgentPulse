import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DESKTOP_DIR = path.join(ROOT, 'desktop');

const isStandalone = process.argv.includes('--standalone');
const RELEASE_DIR = path.join(ROOT, 'release', isStandalone ? 'AgentPulse-Standalone' : 'AgentPulse');
const ZIP_PATH = path.join(ROOT, 'release', isStandalone ? 'AgentPulse-win-x64-standalone.zip' : 'AgentPulse-win-x64-slim.zip');

// Generate crisp 32x32 RGBA ICO icon (dark zinc tile + pulse waveform + live dot)
function generateIco(outPath) {
  const W = 32, H = 32;
  const pixels = Buffer.alloc(W * H * 4);
  const setPx = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const idx = ((H - 1 - y) * W + x) * 4;
    pixels[idx] = b; pixels[idx + 1] = g; pixels[idx + 2] = r; pixels[idx + 3] = a;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = Math.max(0, 6 - x, x - (W - 7));
      const dy = Math.max(0, 6 - y, y - (H - 7));
      const dist = Math.hypot(dx, dy);
      if (dist <= 6.2) {
        if (dist > 5.0) setPx(x, y, 56, 56, 68, 255);
        else setPx(x, y, 21, 21, 26, 255);
      }
    }
  }
  const drawLine = (x0, y0, x1, y1, r, g, b) => {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2;
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x0 + ((x1 - x0) * i) / steps);
      const y = Math.round(y0 + ((y1 - y0) * i) / steps);
      setPx(x, y, r, g, b, 255);
      setPx(x, y + 1, r, g, b, 255);
    }
  };
  drawLine(5, 17, 10, 17, 244, 244, 245);
  drawLine(10, 17, 13, 9, 244, 244, 245);
  drawLine(13, 9, 17, 23, 244, 244, 245);
  drawLine(17, 23, 20, 15, 244, 244, 245);
  drawLine(20, 15, 23, 17, 244, 244, 245);
  drawLine(23, 17, 26, 17, 244, 244, 245);
  for (let y = 6; y <= 9; y++) for (let x = 22; x <= 25; x++) setPx(x, y, 34, 197, 94, 255);

  const bmpHeader = Buffer.alloc(40);
  bmpHeader.writeUInt32LE(40, 0);
  bmpHeader.writeInt32LE(W, 4);
  bmpHeader.writeInt32LE(H * 2, 8);
  bmpHeader.writeUInt16LE(1, 12);
  bmpHeader.writeUInt16LE(32, 14);
  bmpHeader.writeUInt32LE(pixels.length, 20);
  const imageData = Buffer.concat([bmpHeader, pixels, Buffer.alloc(H * 4)]);

  const icoHeader = Buffer.alloc(22);
  icoHeader.writeUInt16LE(1, 2);
  icoHeader.writeUInt16LE(1, 4);
  icoHeader.writeUInt8(W, 6);
  icoHeader.writeUInt8(H, 7);
  icoHeader.writeUInt16LE(1, 10);
  icoHeader.writeUInt16LE(32, 12);
  icoHeader.writeUInt32LE(imageData.length, 14);
  icoHeader.writeUInt32LE(22, 18);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.concat([icoHeader, imageData]));
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function run(cmd, cwd = ROOT) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { cwd, stdio: 'inherit' });
}

console.log(
  isStandalone
    ? '=== Building AgentPulse.exe STANDALONE (Zero Prerequisites: Self-Contained .NET + Bundled Node.js) ==='
    : '=== Building AgentPulse.exe SLIM (Uses installed .NET 10 + Node.js) ==='
);

// 1. Icon + Vite frontend build
generateIco(path.join(DESKTOP_DIR, 'app.ico'));
run('npm run build', ROOT);

// 2. Publish Windows desktop binary
const publishDir = path.join(DESKTOP_DIR, 'bin', isStandalone ? 'publish-standalone' : 'publish');
fs.rmSync(publishDir, { recursive: true, force: true });

const publishFlags = isStandalone
  ? '-c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:EnableCompressionInSingleFile=true'
  : '-c Release -r win-x64 --no-self-contained -p:PublishSingleFile=true';

run(`dotnet publish "${path.join(DESKTOP_DIR, 'AgentPulse.csproj')}" ${publishFlags} -o "${publishDir}"`, DESKTOP_DIR);

// 3. Stage portable release folder
fs.rmSync(RELEASE_DIR, { recursive: true, force: true });
fs.mkdirSync(RELEASE_DIR, { recursive: true });

for (const entry of fs.readdirSync(publishDir, { withFileTypes: true })) {
  const s = path.join(publishDir, entry.name);
  const d = path.join(RELEASE_DIR, entry.name);
  if (entry.isDirectory()) copyDir(s, d);
  else if (!entry.name.endsWith('.pdb')) fs.copyFileSync(s, d);
}

const appOut = path.join(RELEASE_DIR, 'app');
copyDir(path.join(ROOT, 'dist'), path.join(appOut, 'dist'));
copyDir(path.join(ROOT, 'server'), path.join(appOut, 'server'));
copyDir(path.join(ROOT, 'bin'), path.join(appOut, 'bin'));
fs.mkdirSync(path.join(appOut, '.agents'), { recursive: true });
fs.copyFileSync(path.join(ROOT, '.agents', 'telemetry-hook.mjs'), path.join(appOut, '.agents', 'telemetry-hook.mjs'));
fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(appOut, 'package.json'));

// Bundle node.exe in standalone mode so end users need ZERO installs (no Node.js, no .NET!)
if (isStandalone) {
  const runtimeOut = path.join(appOut, 'runtime');
  fs.mkdirSync(runtimeOut, { recursive: true });
  fs.copyFileSync(process.execPath, path.join(runtimeOut, 'node.exe'));
  console.log(`✓ Bundled portable node.exe (${(fs.statSync(process.execPath).size / 1048576).toFixed(1)} MB)`);
}

// Create ready-to-share ZIP archive on Windows
if (process.platform === 'win32' && (isStandalone || process.argv.includes('--zip'))) {
  fs.rmSync(ZIP_PATH, { force: true });
  run(
    `powershell -NoProfile -Command "Compress-Archive -Path '${RELEASE_DIR}\\*' -DestinationPath '${ZIP_PATH}' -Force"`,
    ROOT
  );
}

let totalBytes = 0;
const walkSize = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkSize(p);
    else totalBytes += fs.statSync(p).size;
  }
};
walkSize(RELEASE_DIR);

const exeSizeMb = (fs.statSync(path.join(RELEASE_DIR, 'AgentPulse.exe')).size / 1048576).toFixed(2);
const totalMb = (totalBytes / 1048576).toFixed(2);

console.log(`\n✓ Build complete:`);
console.log(`  Executable : ${path.join(RELEASE_DIR, 'AgentPulse.exe')} (${exeSizeMb} MB)`);
console.log(`  Folder size: ${totalMb} MB`);
if (fs.existsSync(ZIP_PATH)) {
  console.log(`  Shareable ZIP: ${ZIP_PATH} (${(fs.statSync(ZIP_PATH).size / 1048576).toFixed(2)} MB)`);
}
console.log('');
