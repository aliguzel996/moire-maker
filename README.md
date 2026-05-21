# Moire Maker

Moire Maker is a web and Windows app for creating realistic moire screen-camera interference effects from images and videos.

## Features

- Image and video upload
- Camera and screen pattern layers
- Independent density and rotation controls
- Preset and custom moire patterns
- Chromatic aberration color and strength controls
- Lens distortion, shadows, highlights, and exposure controls
- Source zoom and pan
- JPG export at 0.5x, 1x, 2x, and 4x
- GIF and video export
- Static web build for cPanel
- Windows portable and setup builds

## Builds

- Web/cPanel build: `web app`
- Windows portable executable: `windows app/moire-maker-portable-0.1.0.exe`
- Itch setup installer: `itch build/moire-maker-setup-0.1.0.exe`

## Development

```bash
npm install
npm run dev
```

## Production

```bash
npm run build:web
npm run dist:win
npm run dist:itch
```
