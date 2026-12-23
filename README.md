# FramePull

Find **your** photos and videos in any shared link — privately, in seconds, without scrolling through hundreds of files.

**Live demo:** [https://framepull-app.netlify.app](https://framepull-app.netlify.app)

## Features

- **In-browser ArcFace face matching** ([`src/lib/faceEngine.js`](src/lib/faceEngine.js))
  - Uses **InsightFace SCRFD 500M** face detection and **ArcFace WebFace600K (`w600k_mbf.onnx`, 512-d embeddings)** via `onnxruntime-web` WASM.
  - Exact **5-point Umeyama similarity alignment** to `112×112` with **horizontal-flip test-time augmentation** for reliable matching across varied lighting, glasses, beards, and angles.
  - Your selfie and face embeddings never leave your browser. All model weights and WASM runtimes are served locally from `public/onnx/` and `public/ort/`.
- **Universal public link & local file support** ([`netlify/functions/_lib/scanner.mjs`](netlify/functions/_lib/scanner.mjs))
  - **Google Drive** folders (with recursive parallel subfolder scanning and nested folder support) and single file links.
  - **Dropbox** shared links, public web galleries/albums, and direct image/video URLs with SSRF protection.
  - **Local drag & drop** for photos and videos (`JPG`, `PNG`, `WebP`, `MP4`, `MOV`, `WebM`).
- **Folder-wise organization**
  - Automatically groups multi-folder links into clean sections with folder filter pills and per-folder selection.
  - Preserves subfolder paths inside exported ZIP archives.
- **Videos included**
  - Discovers and lists videos in a dedicated **Videos** tab alongside **All**, **Matches**, and **People**.
  - Local uploaded videos are scanned across multiple sampled frames (20%, 50%, 80%); Google Drive videos are matched via their cover thumbnails and stream inline via the Drive preview player.
- **Click any face to find everyone** ([`src/components/LightboxModal.jsx`](src/components/LightboxModal.jsx))
  - Opening any photo or video shows a strip of every unique face present, with hover highlight on photos and total item counts across the link.
  - Click any face to instantly view all photos and videos of that person.
- **One-off scan privacy**
  - No accounts, no database, no `localStorage` history, `Cache-Control: no-store` on proxied assets, and a one-click **New link** reset that wipes everything from memory.
- **Clean, distraction-free UI**
  - No strictness sliders and no accuracy percentage badges on photos.

## Project Structure

```text
framepull/
├── netlify/
│   └── functions/
│       ├── _lib/scanner.mjs      # Shared Drive/web scanner & SSRF guard
│       ├── demo.mjs              # Sample event metadata (3 folders)
│       ├── drive-download.mjs    # Drive download proxy / large-file 302 redirect
│       ├── drive-thumb.mjs       # Drive thumbnail proxy
│       ├── health.mjs            # Health endpoint
│       ├── proxy-image.mjs       # SSRF-protected CORS image proxy
│       ├── scan-folder.mjs       # Single-folder BFS endpoint
│       └── scan-link.mjs         # Unified root link scanner
├── public/
│   ├── demo/                     # Sample event photos & guest selfies
│   ├── onnx/                     # SCRFD 500M & ArcFace w600k_mbf ONNX weights
│   └── ort/                      # onnxruntime-web SIMD WASM runtime
├── server/
│   └── index.js                  # Local Express server mirroring Netlify Functions
├── src/
│   ├── components/
│   │   ├── CameraModal.jsx       # Live webcam selfie capture
│   │   └── LightboxModal.jsx     # Photo/video viewer + clickable face strip
│   ├── lib/
│   │   ├── downloadZip.js        # Direct downloads & folder-preserving JSZip export
│   │   └── faceEngine.js         # SCRFD + ArcFace 512-d WASM inference & clustering
│   ├── App.jsx                   # Main app workflow & BFS folder crawler
│   ├── index.css                 # Editorial light design system
│   └── main.jsx                  # Entry point
├── .env.example
├── index.html
├── netlify.toml
├── package.json
└── vite.config.js
```

## Run Locally

```bash
git clone https://github.com/Sudhanshuhh/framepull.git
cd framepull
npm install
npm run build
npm start
```

Open `http://localhost:3456`.

### Optional: Full Google Drive Pagination

Google Drive's anonymous folder preview caps a single folder at ~50 items. For full `nextPageToken` pagination across thousands of photos and videos in huge folders:

1. Copy `.env.example` to `.env` (or set an environment variable in Netlify scoped to **Functions**).
2. Add your Google Drive API v3 key:
   ```env
   GOOGLE_DRIVE_API_KEY=your_api_key_here
   ```
3. Restart / redeploy.

## License & Third-Party Models

- Application code is licensed under the [MIT License](LICENSE).
- Bundled InsightFace `buffalo_s` ONNX models (`det_500m.onnx` and `w600k_mbf.onnx` in `public/onnx/`) are provided upstream by [InsightFace](https://github.com/deepinsight/insightface) for **non-commercial research purposes**; review upstream licensing before commercial redistribution.
