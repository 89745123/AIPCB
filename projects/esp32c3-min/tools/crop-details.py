#!/usr/bin/env python
"""Generate the visual-QA detail crops for the merged 2-page project.

Page 2 (screenshots/1_ESP32C3_MIN.png, 1511x1138): same crops as the pre-merge
round (the schematic geometry did not change).
Page 1 (screenshots/SYSTEM.png, 1701x1191): block-diagram overview crops.
"""
import os

from PIL import Image

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(BASE, 'screenshots')
DET = os.path.join(SHOTS, 'details')
os.makedirs(DET, exist_ok=True)

SCH = [
    ('01-usbc-input-j1-r1-r2.png', (25, 150, 345, 450), 3),
    ('02-usbc-bottom-rows-5v-gnd.png', (60, 325, 250, 390), 8),
    ('03-ldo-u2-c1-c2-c3.png', (360, 240, 690, 520), 3),
    ('04-mcu-u1.png', (925, 240, 1250, 580), 3),
    ('05-buttons-sw1-sw2.png', (680, 635, 1030, 740), 4),
    ('06-led-d1-r5.png', (600, 730, 890, 840), 5),
    ('07-header-j2.png', (1280, 430, 1465, 590), 4),
    ('08-en-boot-r3-r4-c4.png', (725, 255, 920, 540), 3),
    ('09-titleblock.png', (780, 915, 1500, 1120), 2),
]
SYS = [
    ('10-system-title.png', (100, 100, 1600, 250), 2),
    ('11-system-usb-ldo-legend.png', (100, 380, 900, 1120), 2),
    ('12-system-mcu.png', (850, 290, 1350, 790), 2),
    ('13-system-header.png', (1330, 290, 1650, 790), 2),
    ('14-system-buttons.png', (850, 780, 1400, 1080), 2),
]

for name, box, scale in SCH:
    im = Image.open(os.path.join(SHOTS, '1_ESP32C3_MIN.png'))
    c = im.crop(box)
    c = c.resize((c.width * scale, c.height * scale), Image.LANCZOS)
    c.save(os.path.join(DET, name))
    print(f'{name} {c.size}')

for name, box, scale in SYS:
    im = Image.open(os.path.join(SHOTS, 'SYSTEM.png'))
    c = im.crop(box)
    c = c.resize((c.width * scale, c.height * scale), Image.LANCZOS)
    c.save(os.path.join(DET, name))
    print(f'{name} {c.size}')
