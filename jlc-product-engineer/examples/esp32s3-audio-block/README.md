# ESP32-S3 audio system block diagram

`diagram.json` is the pixel-coordinate layout spec (schema
`blockdiagram-spec/v1`) for a one-page system block diagram. It is rendered by:

```bash
node scripts/render-blockdiagram.js --spec examples/esp32s3-audio-block/diagram.json \
  --dir <project-dir> --force
```

The output is an A3 schematic-only `.eprj3` project whose `SYSTEM` sheet contains
editable EasyEDA graphic records (RECT/POLY/CIRCLE/ARC/TEXT), not electrical
components or nets.

Mapping: reference image content bbox `[40, 64, 1285, 665]` px, scale `1.2`
schematic units per reference pixel, centered on the A3 page (1680 × 1170
units). Override with `--scale`.
