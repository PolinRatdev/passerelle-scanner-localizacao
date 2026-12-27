#!/usr/bin/env python3
"""Ícone original do Passerelle — Scanner de Localização para Tradutores de Jogos (v1).
Uma lupa de aço sobre um sol nascente pixelado em tons de alabastro e
dourado, no céu violeta da noite — o amanhecer da tradução. Desenho 100%
original: grade de pixels 64x64, ampliada com NEAREST para manter os
pixels duros. Gera icon.png (256) e icon.ico (16/32/48/256)."""
from PIL import Image
import struct
import math

W = 64
SKY_TOP = (36, 26, 56)
SKY_MID = (74, 58, 107)
GLOW = (179, 84, 30)
GLOW2 = (232, 169, 31)
SUN_TOP = (255, 243, 196)
SUN_MID = (246, 201, 69)
SUN_BOT = (232, 169, 31)
HILL = (29, 20, 48)
GROUND = (36, 26, 56)
STEEL_HI = (244, 244, 244)
STEEL_LO = (143, 143, 143)
STEEL_DK = (90, 90, 90)
STAR = (255, 233, 168)
GLASS = (180, 210, 235)

img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
px = img.load()

def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))

# Céu: noite violeta -> brilho do amanhecer perto do horizonte.
HORIZON = 38
for y in range(HORIZON + 1):
    if y < 20:
        c = lerp(SKY_TOP, SKY_MID, y / 20.0)
    else:
        c = lerp(SKY_MID, GLOW, (y - 20) / 18.0)
        if y >= 35:
            c = lerp(c, GLOW2, (y - 35) / 3.0 * 0.7)
    for x in range(W):
        px[x, y] = c + (255,)

# Estrelas.
for (sx, sy) in [(8, 6), (20, 4), (52, 8), (12, 13), (56, 16), (38, 10), (5, 18), (60, 22)]:
    px[sx, sy] = STAR + (255,)

# Sol nascente: círculo pixelado, centro (28, 32), raio 12.
CX, CY, R = 28, 32, 12
for y in range(CY - R, CY + R + 1):
    for x in range(CX - R, CX + R + 1):
        dx, dy = x - CX, y - CY
        if dx * dx + dy * dy <= R * R:
            t = (y - (CY - R)) / (2.0 * R)
            if t < 0.35:
                c = lerp(SUN_TOP, SUN_MID, t / 0.35)
            else:
                c = lerp(SUN_MID, SUN_BOT, (t - 0.35) / 0.65)
            px[x, y] = c + (255,)

# Colinas escuras.
for x in range(W):
    h = HORIZON + round(2.2 * math.sin(x / 9.0) + 1.6 * math.sin(x / 4.3 + 1.7))
    for y in range(max(h, 0), W):
        px[x, y] = HILL + (255,) if y < 46 else GROUND + (255,)

# Lupa: anel de aço centrado no sol (raio externo 19, interno 15),
# cabo em diagonal para baixo-direita.
LX, LY, RO, RI = 28, 30, 19, 15
for y in range(W):
    for x in range(W):
        d = math.sqrt((x - LX) ** 2 + (y - LY) ** 2)
        if RI <= d <= RO:
            t = (d - RI) / (RO - RI)
            c = lerp(STEEL_HI, STEEL_DK, t)
            px[x, y] = c + (255,)
        elif d < RI:
            # Vidro: clareia o que está atrás (sol mais claro).
            r, g, b, a = px[x, y]
            px[x, y] = (min(255, r + 45), min(255, g + 45), min(255, b + 30), a)
# Brilho do vidro: faixa diagonal clara.
for i in range(10):
    x, y = 20 + i, 18 + i
    if 0 <= x < W and 0 <= y < W:
        r, g, b, a = px[x, y]
        if a:
            px[x, y] = (min(255, r + 60), min(255, g + 60), min(255, b + 60), a)
# Cabo da lupa: da borda do anel (41, 43) até (56, 58).
for i in range(16):
    x, y = 41 + i, 43 + i
    if 0 <= x < W and 0 <= y < W:
        px[x, y] = STEEL_LO + (255,)
        if x + 1 < W:
            px[x + 1, y] = STEEL_DK + (255,)

# Cantos arredondados + borda de aço (2px).
RAD = 10
for y in range(W):
    for x in range(W):
        cx = min(max(x, RAD), W - 1 - RAD)
        cy = min(max(y, RAD), W - 1 - RAD)
        if (x - cx) ** 2 + (y - cy) ** 2 > RAD * RAD:
            px[x, y] = (0, 0, 0, 0)
for y in range(W):
    for x in range(W):
        if px[x, y][3] == 0:
            continue
        edge = False
        for (dx, dy) in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < W and 0 <= ny < W and px[nx, ny][3] == 0:
                edge = True
        if edge:
            t = y / float(W - 1)
            c = lerp(STEEL_HI, STEEL_LO, t)
            px[x, y] = c + (255,)

def nearest(im, size):
    return im.resize((size, size), Image.NEAREST)

import os
OUT = os.path.dirname(os.path.abspath(__file__))
png256 = nearest(img, 256)
png256.save(os.path.join(OUT, 'icon.png'))

sizes = [16, 32, 48, 256]
import io
blobs = []
for s in sizes:
    buf = io.BytesIO()
    nearest(img, s).save(buf, 'PNG')
    blobs.append(buf.getvalue())
out = io.BytesIO()
out.write(struct.pack('<HHH', 0, 1, len(sizes)))
offset = 6 + 16 * len(sizes)
for s, blob in zip(sizes, blobs):
    w = 0 if s == 256 else s
    out.write(struct.pack('<BBBBHHII', w, w, 0, 0, 1, 32, len(blob), offset))
    offset += len(blob)
for blob in blobs:
    out.write(blob)
with open(os.path.join(OUT, 'icon.ico'), 'wb') as f:
    f.write(out.getvalue())
print('icon.png 256:', png256.size)
print('icon.ico bytes:', len(out.getvalue()), 'tamanhos:', sizes)
