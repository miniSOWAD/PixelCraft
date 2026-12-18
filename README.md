# PixelCraft Image Studio

A Next.js image utility with three editing modes:

- **Resize:** set exact width and height in pixels, lock/unlock the source aspect ratio, and choose Fit, Fill (center crop), or Stretch.
- **Compress:** set a maximum target size in KB, search for the best JPEG/WebP quality that fits, and optionally reduce dimensions when needed.
- **Shape:** draw a freehand, rectangle, or ellipse selection and choose whether to keep the selected area or remove it. Transparent regions are supported by PNG and WebP exports.

The editor uses the browser Canvas API for editing and exports. A small Node.js/Sharp endpoint (`/api/decode`) is used only as a fallback when a browser cannot decode an uploaded format directly. The fallback converts the image to PNG for editing and does not save the uploaded file.

## Requirements

- Node.js 20.9 or newer
- npm

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

For a production build:

```bash
npm run build
npm start
```

## Supported formats and notes

- **Input:** common browser-decodable image formats such as JPEG, PNG, WebP, GIF, BMP, SVG, and AVIF. TIFF and HEIC/HEIF are attempted through the Sharp fallback; actual support depends on the codecs included in the installed Sharp/libvips build.
- **Output:** JPEG, PNG, and WebP.
- Animated GIFs are edited as a still image (typically the currently decoded/first frame), not as an animation. Animated export is not implemented.
- PNG is lossless, so it cannot use quality-based compression. The compressor can reduce its dimensions when that option is enabled, but it may still be impossible to reach a very small target without switching to WebP or JPEG.
- A target file size is treated as a maximum. Exact byte-for-byte sizes are not guaranteed; the tool aims to get at or below the target while retaining as much quality as possible.
- JPEG does not support transparency. Transparent areas are filled with white when exporting JPEG.
- Maximum upload size: 30 MB. Maximum decoded image area: 40 megapixels. Maximum dimension: 12,000 pixels.

## Project layout

```text
image-studio/
├── app/
│   ├── api/decode/route.ts   # Sharp fallback decoder
│   ├── globals.css           # Responsive interface styles
│   ├── layout.tsx
│   └── page.tsx
├── components/
│   └── image-editor.tsx      # Main editor and UI state
├── lib/
│   └── image-processing.ts  # Canvas masks, resize, encoding and compression
├── next.config.mjs
├── package.json
└── tsconfig.json
```

## Deployment notes

Deploy to a Node.js-compatible host that supports Next.js API routes and the Sharp native dependency. For serverless platforms, confirm that Sharp binaries for the deployment runtime are available. The image decoder endpoint processes files in memory and has a 30 MB request limit in the application logic.
