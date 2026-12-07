#!/usr/bin/env python3
"""rom-vers-js.py — fabrique rom-mo5.js à partir d'une ROM du MO5 (16384 octets : BASIC 1.0 et moniteur,
par exemple mo5-v1.1.rom de DCMOTO).

Usage : python3 outils/rom-vers-js.py mo5-v1.1.rom rom-mo5.js
"""
import base64, sys

if len(sys.argv) != 3:
    sys.exit(__doc__)
rom = open(sys.argv[1], 'rb').read()
if len(rom) != 16384 or rom[0x3FFE] < 0xF0:
    sys.exit("Ce fichier n'est pas la ROM du MO5 (16384 octets : BASIC 1.0 puis moniteur).")
with open(sys.argv[2], 'w', encoding='utf-8') as f:
    f.write('/* ROM du Thomson MO5 (16 Ko : BASIC 1.0 et moniteur), encodée en base64 */\n')
    f.write('var MO5_ROM = "' + base64.b64encode(rom).decode('ascii') + '";\n')
print('%s écrit (%d octets de ROM)' % (sys.argv[2], len(rom)))
