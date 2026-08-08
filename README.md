# Shatter

Shatter is a neon top-down space-rock shooter for the browser. You pilot an inertial ship, curve shots through a central gravity well, split drifting rocks through escalating waves, and survive a hunting saucer.

## Install

```bash
npm ci
```

## Development

```bash
npm run dev
```

Open the local Vite URL in a browser.

## Production Build

```bash
npm run build
```

The static site is written to `dist/` and can be served as-is from any static file server.

## Controls

- Menus: `Up`/`Down` or `W`/`S`, confirm with `Enter` or `Space`, back with `Esc`
- Fly: rotate with `Left`/`Right` or `A`/`D`, thrust with `Up` or `W`
- Fire: `Space`
- Pause: `Esc` or `P`
- Mute: `M`
- Debug overlay: backtick

## Automation

The browser exposes `window.__shatter` with the deterministic debug and automation API described in `specs/instrumentation.md`.
