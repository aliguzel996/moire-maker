const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const sourceSvg = path.join(root, 'build', 'icons', 'moire-maker.svg');
const iconDir = path.join(root, 'build', 'icons');
const publicDir = path.join(root, 'public');
const sizes = [16, 32, 48, 64, 128, 256, 512];

function pngToIco(images) {
  const headerSize = 6;
  const entrySize = 16;
  const directorySize = headerSize + images.length * entrySize;
  const totalSize = directorySize + images.reduce((sum, image) => sum + image.buffer.length, 0);
  const ico = Buffer.alloc(totalSize);

  ico.writeUInt16LE(0, 0);
  ico.writeUInt16LE(1, 2);
  ico.writeUInt16LE(images.length, 4);

  let imageOffset = directorySize;
  images.forEach((image, index) => {
    const entryOffset = headerSize + index * entrySize;
    ico.writeUInt8(image.size >= 256 ? 0 : image.size, entryOffset);
    ico.writeUInt8(image.size >= 256 ? 0 : image.size, entryOffset + 1);
    ico.writeUInt8(0, entryOffset + 2);
    ico.writeUInt8(0, entryOffset + 3);
    ico.writeUInt16LE(1, entryOffset + 4);
    ico.writeUInt16LE(32, entryOffset + 6);
    ico.writeUInt32LE(image.buffer.length, entryOffset + 8);
    ico.writeUInt32LE(imageOffset, entryOffset + 12);
    image.buffer.copy(ico, imageOffset);
    imageOffset += image.buffer.length;
  });

  return ico;
}

async function renderBasePng(size) {
  const htmlPath = path.join(iconDir, '.render-icon.html');
  const sourceUrl = sourceSvg.replace(/\\/g, '/').replace(/#/g, '%23');
  const win = new BrowserWindow({
    width: size,
    height: size,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    webPreferences: {
      offscreen: true,
      backgroundThrottling: false
    }
  });

  const html = `<!doctype html>
    <html>
      <head>
        <meta charset="utf-8" />
        <style>
          html, body { width: ${size}px; height: ${size}px; margin: 0; overflow: hidden; background: transparent; }
          img { display: block; width: ${size}px; height: ${size}px; }
        </style>
      </head>
      <body>
        <img src="file:///${sourceUrl}" />
      </body>
    </html>`;

  fs.writeFileSync(htmlPath, html);
  await win.loadFile(htmlPath);
  await new Promise((resolve) => setTimeout(resolve, 80));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  win.destroy();
  fs.rmSync(htmlPath, { force: true });
  return image.toPNG();
}

async function main() {
  fs.mkdirSync(iconDir, { recursive: true });
  fs.mkdirSync(publicDir, { recursive: true });

  for (const file of fs.readdirSync(iconDir)) {
    if (file.startsWith('.render-')) {
      fs.rmSync(path.join(iconDir, file), { force: true });
    }
  }

  const basePng = await renderBasePng(512);
  const baseImage = nativeImage.createFromBuffer(basePng);
  const pngImages = [];
  for (const size of sizes) {
    const buffer = size === 512 ? basePng : baseImage.resize({ width: size, height: size }).toPNG();
    fs.writeFileSync(path.join(iconDir, `icon-${size}.png`), buffer);
    pngImages.push({ size, buffer });
  }

  const icon512 = pngImages.find((image) => image.size === 512).buffer;
  fs.writeFileSync(path.join(iconDir, 'icon.png'), icon512);
  fs.writeFileSync(path.join(publicDir, 'favicon.png'), icon512);
  fs.writeFileSync(path.join(iconDir, 'icon.ico'), pngToIco(pngImages.filter((image) => image.size <= 256)));
}

app.whenReady().then(main).then(() => app.quit()).catch((error) => {
  console.error(error);
  app.quit();
  process.exitCode = 1;
});
