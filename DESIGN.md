---
version: alpha
name: Mystical Assistant
description: Dashboard and Telegram Mini App for a bridge that runs Claude Code on your own machine. Dark-first HUD panels on a slate ground; the default theme is pebble-sky.
colors:
  acc: "#4fa3ff"
  ask: "#ff8c5a"
  info: "#4fd8e8"
  ok: "#30d158"
  warn: "#f5c542"
  err: "#ff5d5d"
  purple: "#c49bff"
  canvas: "#131419"
  panel: "#23242b"
  panel2: "#1b1c22"
  tx: "#d2d3da"
  txb: "#f7f7fa"
  txm: "#b3b4bd"
  txd: "#9a9ba5"
typography:
  ui:
    fontFamily: Nunito
  mono:
    fontFamily: JetBrains Mono
rounded:
  base: 12px
---

## Overview

A remote-dev bridge: one dashboard, one Mini App, one bot, all showing the same sessions. Calm slate panels; colour is spent on meaning, not decoration.

## Colors

`acc` is "you" (your actions, your selection). `ask` is reserved for "waits on you". `info` marks system and provenance information. Status colours (`ok`, `warn`, `err`) only ever carry status.

## Themes

| token | pebble-sky (default) | pebble-sky-light |
|---|---|---|
| acc | #4fa3ff | #0268c0 |
| ask | #ff8c5a | #b14606 |
| info | #4fd8e8 | #096e79 |

## Typography

UI text uses the theme's UI font; labels, keys, counts and tags use the mono font.

## Shapes

Panels use the `base` radius. It is a panel radius, never a pill.
