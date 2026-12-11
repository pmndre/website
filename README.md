# website

The website at pmnd.re.

Plain static files, served as they are. No build step.

| File | What it is |
|---|---|
| `index.html` | The page: the plain black P in the center, corner links and dates, and the WebGL ASCII light canvas |
| `style.css` | Off-white paper surface, plain black P mark, monospace corner typography |
| `main.js` | WebGL 2.5D area-light and soft-shadow ASCII shader (with Canvas 2D fallback) |
| `fonts/` | JetBrains Mono and Archivo (SIL Open Font License, beside each) |
| `favicon.svg` | The P |

To look at it locally:

```bash
python3 -m http.server 5310 --bind 127.0.0.1
```

The page names its stylesheet and script with a version (`?v=16` in `index.html`): pmnd.re lets browsers keep them for four hours, so raise it with every change to them.
