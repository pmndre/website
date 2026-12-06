# website

The website at pmnd.re.

Plain static files, served as they are. No build step.

| File | What it is |
|---|---|
| `index.html` | The page: the multi-faceted P in the center, corner links and dates, and the WebGL light canvas |
| `style.css` | Off-white gallery surface, stationary four-facet P, monospace corner typography |
| `main.js` | Physical 2.5D WebGL area-light and soft-shadow simulation (with Canvas 2D fallback) |
| `fonts/` | JetBrains Mono and Archivo (SIL Open Font License, beside each) |
| `favicon.svg` | The P |

To look at it locally:

```bash
python3 -m http.server 5310 --bind 127.0.0.1
```

The page names its stylesheet and script with a version (`?v=11` in `index.html`): pmnd.re lets browsers keep them for four hours, so raise it with every change to them.
