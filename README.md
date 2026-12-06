# Simple PDF Editor

A lightweight, privacy-first PDF editor that runs **100% in your browser** — no backend, no build step, and no file uploads to any server.

## Features

- **Add Text**: Click anywhere on a PDF page to insert text, customize font size and color, or double-click existing text to edit.
- **Freehand Draw & Highlight**: Sketch notes or highlight important lines with adjustable stroke width and color.
- **Signatures**: Draw your signature on a pad or type a cursive signature, then place and resize it on any page.
- **Insert Images**: Add PNG, JPG, or WebP images and resize or drag them into place.
- **Select, Move & Undo/Redo**: Reposition annotations anytime with full undo/redo (`Ctrl+Z` / `Ctrl+Y`) and `Delete` support.
- **Start from Blank PDF**: Test or create quick single-page PDFs even without an existing file.
- **Export Edited PDF**: Download a clean, flattened PDF ready to share.

## Quick Start

### Option 1: Open locally
Simply open `index.html` in any modern web browser, or serve the folder with a static server:

```bash
# Python 3
python -m http.server 8080
```

Then visit `http://localhost:8080`.

### Option 2: Host free on GitHub Pages
1. Upload this repository to GitHub.
2. Go to **Settings -> Pages**.
3. Under **Build and deployment**, select **Deploy from a branch** (`main` / `(root)`).
4. Save, and your live PDF editor will be available at `https://<your-username>.github.io/<repo-name>/`.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `V` | Select & Move tool |
| `T` | Text tool |
| `D` | Freehand Draw tool |
| `H` | Highlight tool |
| `S` | Open Signature modal |
| `I` | Insert Image |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo |
| `Delete` / `Backspace` | Delete selected item |

## Tech Stack

- Vanilla HTML, CSS, and JavaScript
- [PDF.js](https://mozilla.github.io/pdf.js/) for rendering PDF pages
- [pdf-lib](https://pdf-lib.js.org/) for modifying and exporting PDFs

## License

MIT License — see [LICENSE](LICENSE).
