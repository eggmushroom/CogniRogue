"""Regenerate the game's synthesized sound effects (stdlib only)."""

import math
import random
import struct
import wave
from pathlib import Path

RATE = 32_000
OUT = Path(__file__).resolve().parents[1] / "assets" / "sfx"


def tone(frequency, t):
    return math.sin(math.tau * frequency * t)


def envelope(t, rise, decay):
    return (1 - math.exp(-t / rise)) * math.exp(-t / decay) if t >= 0 else 0


def noise_band(low, high, seed):
    rng = random.Random(seed)
    a = 1 - math.exp(-math.tau * low / RATE)
    b = 1 - math.exp(-math.tau * high / RATE)
    lo = hi = 0.0
    while True:
        white = rng.uniform(-1, 1)
        lo += a * (white - lo)
        hi += b * (white - hi)
        yield hi - lo


def hurt(t, edge, cloth):
    # One compact contact: an abrasive edge, followed by a falling, muffled body.
    phase = 78 * t + 157 * 0.014 * (1 - math.exp(-t / 0.014))
    body = (math.sin(math.tau * phase) + 0.31 * math.sin(math.tau * 2 * phase))
    weight = 0.69 * body * envelope(t, 0.0016, 0.043)
    scrape = 0.71 * edge * envelope(t, 0.0007, 0.011)
    rasp = 0.41 * cloth * envelope(t, 0.003, 0.032)
    bite = 0.13 * (tone(1590, t) + 0.46 * tone(2517, t)) * envelope(t, 0.0008, 0.008)
    return weight + scrape + rasp + bite


def guard(t, air):
    # Rush of air, rising resonance, then a clasp as the two arcs reach their tips.
    swell = 0.46 * air * envelope(t, 0.022, 0.094)
    phase = 392 * t - 96 * 0.048 * (1 - math.exp(-t / 0.048))
    root = 0.46 * (tone(1, phase) + 0.18 * tone(784, t)) * envelope(t, 0.021, 0.176)
    fifth_at = t - 0.026
    third_at = t - 0.055
    fifth = 0.32 * tone(587.33, fifth_at) * envelope(fifth_at, 0.050, 0.145)
    third = 0.21 * tone(987.77, third_at) * envelope(third_at, 0.048, 0.115)
    light = envelope(t - 0.083, 0.032, 0.083)
    glimmer = light * (0.078 * tone(1174.66, t) + 0.033 * tone(1568, t))
    latch = t - 0.232
    clasp = (0.19 * tone(784, latch) + 0.14 * tone(196, latch) + 0.22 * air) * envelope(latch, 0.002, 0.055)
    return swell + root + fifth + third + glimmer + clasp


def shatter(t, crack, grit):
    # One impact, not a second hit stacked over the broken shield.
    low = 0.54 * tone(1, 94 * t + 1.6 * (1 - math.exp(-95 * t))) * envelope(t, 0.001, 0.039)
    snap = (0.78 * crack + 0.56 * grit) * envelope(t, 0.0008, 0.018)
    pieces = 0.0
    for start, hz, gain in [(0.006, 1290, 0.18), (0.029, 2053, 0.12), (0.057, 1622, 0.10), (0.096, 2480, 0.055)]:
        age = t - start
        pieces += gain * (tone(hz, age) + 0.7 * crack) * envelope(age, 0.001, 0.046)
    return low + snap + pieces


def verdict_right(t, paper):
    # Two muted wooden notes rise, without a sharp bell overtone.
    tap = 0.29 * paper * envelope(t, 0.001, 0.014)
    low = (0.53 * tone(523.25, t) + 0.08 * tone(1046.50, t)) * envelope(t, 0.004, 0.039)
    later = t - 0.046
    high = (0.46 * tone(659.25, later) + 0.045 * tone(1318.50, later)) * envelope(later, 0.004, 0.040)
    return tap + low + high


def verdict_wrong(t, paper):
    # A single padded stamp lands and drops in pitch; no buzzer or harsh dissonance.
    phase = 155 * t + 78 * 0.023 * (1 - math.exp(-t / 0.023))
    body = math.sin(math.tau * phase) + 0.13 * math.sin(math.tau * 2 * phase)
    return 0.65 * body * envelope(t, 0.0025, 0.029) + 0.50 * paper * envelope(t, 0.001, 0.015)


def return_card(t, paper, edge):
    # The card slides back under the hand with a soft paper edge, not a second pick-up.
    glide = 1.25 * paper * envelope(t, 0.018, 0.034)
    settle = (0.57 * edge + 0.11 * tone(204, t)) * envelope(t - 0.054, 0.003, 0.020)
    return glide + settle


def route(t, paper):
    # A stamp on the route, with a little weight but no combat-like impact.
    phase = 132 * t + 72 * 0.032 * (1 - math.exp(-t / 0.032))
    base = math.sin(math.tau * phase) + 0.28 * math.sin(math.tau * 2 * phase)
    return 0.56 * base * envelope(t, 0.007, 0.044) + 0.36 * paper * envelope(t, 0.0025, 0.021)


def purchase(t):
    # Two loose coins touch, with a damped metal tail and no cash-register jingle.
    def coin(p, frequency):
        modes = tone(frequency, p) + 0.28 * tone(frequency * 1.64, p) + 0.08 * tone(frequency * 2.41, p)
        return modes * envelope(p, 0.0021, 0.028)

    return 0.53 * coin(t, 748) + 0.37 * coin(t - 0.047, 914) + 0.13 * coin(t - 0.081, 674)


def relic(t):
    # Two airy, rounded notes; quieter and slower than the answer verdicts.
    root = 0.52 * (tone(349.23, t) + 0.17 * tone(698.46, t)) * envelope(t, 0.017, 0.074)
    p = t - 0.073
    fifth = 0.38 * (tone(523.25, p) + 0.10 * tone(1046.50, p)) * envelope(p, 0.022, 0.083)
    return root + fifth


def wood(t, frequency, sustain):
    if t < 0:
        return 0
    body = tone(frequency, t) + 0.29 * tone(frequency * 2.01, t)
    tap = tone(frequency * 3.87, t) * envelope(t, 0.001, 0.021)
    return body * envelope(t, 0.004, sustain) + 0.34 * tap


def cadence(pitches, gap, sustain):
    def phrase(t):
        return sum(wood(t - i * gap, hz, sustain) * (1 - 0.08 * i) for i, hz in enumerate(pitches))
    return phrase


def sweep(t, air, edge):
    # A short piston release under a rising paper edge.
    pulse = tone(109 + 710 * t, t) * envelope(t, 0.009, 0.031)
    return pulse + 3.1 * air * envelope(t, 0.013, 0.034) + 1.7 * edge * envelope(t - 0.023, 0.009, 0.015)


def rush(t, air):
    return (air * 3.2 + 0.32 * tone(310 - 860 * t, t)) * envelope(t, 0.019, 0.044)


def block(t, edge):
    return (wood(t, 186, 0.036) + 0.46 * wood(t, 597, 0.046)
            + 0.27 * wood(t - 0.009, 895, 0.034) + edge * 1.9 * envelope(t, 0.001, 0.015))


def page(t, paper):
    return (paper * (envelope(t, 0.017, 0.042) + envelope(t - 0.061, 0.006, 0.019))
            + 0.19 * wood(t - 0.078, 212, 0.012))


def jam(t, paper):
    return page(t, paper) + 0.8 * page(t - 0.063, paper) + 0.6 * page(t - 0.113, paper)


def lightning(t, crackle):
    gate = sum(envelope(t - start, .0007, .017) for start in (0, .026, .069))
    return gate * (crackle * 2.7 + .5 * tone(160 + 78 * tone(67, t), t)) + .44 * wood(t, 106, .036)


def laser(t):
    phase = 210 * t + 820 * .054 * (1 - math.exp(-t / .054))
    return envelope(t, .004, .067) * (tone(1, phase) + .26 * tone(2, phase))


def volley(t, snap):
    return (snap * 2.8 * envelope(t, .001, .012) + wood(t, 124, .021)
            + .38 * wood(t - .026, 632, .012))


def write_clip(name, duration, synth, bands, fade=0.022):
    noise = [noise_band(*band) for band in bands]
    frames = [
        synth(i / RATE, *(next(band) for band in noise))
        * math.sin(math.pi / 2 * min(1, (duration - i / RATE) / fade)) ** 2
        for i in range(round(duration * RATE))
    ]
    scale = 0.82 * 32767 / max(map(abs, frames))
    with wave.open(str(OUT / f"{name}.wav"), "wb") as wav:
        wav.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        wav.writeframes(struct.pack(f"<{len(frames)}h", *(round(x * scale) for x in frames)))


if __name__ == "__main__":
    write_clip("lightning", .149, lightning, ((540, 5200, 153),))
    write_clip("laser", .172, laser, ())
    write_clip("volley", .089, volley, ((180, 3400, 157),))
    write_clip("data", .143, cadence([1174.66, 880, 587.33, 440], .024, .019), ())
    write_clip("matrix", .187, cadence([293.66, 587.33, 880], .033, .047), ())
    write_clip("thrust", 0.096, sweep, ((330, 2300, 53), (2000, 6200, 59)))
    write_clip("rush", 0.137, rush, ((180, 1250, 137),))
    write_clip("block", 0.181, block, ((650, 4400, 41),))
    write_clip("gain", 0.362, cadence([440, 587.33, 880], 0.063, 0.071), ())
    write_clip("grow", 0.406, cadence([110, 146.83, 220], 0.07, 0.105), ())
    write_clip("watch", 0.189, cadence([294, 220], 0.071, 0.039), ())
    write_clip("heal", 0.457, cadence([293.66, 440, 523.25, 659.25], 0.073, 0.088), ())
    write_clip("victory", 0.391, cadence([293.66, 440, 587.33, 739.99], 0.048, 0.086), ())
    write_clip("defeat", 0.465, cadence([293.66, 220, 146.83, 73.42], 0.073, 0.096), ())
    write_clip("page", 0.158, page, ((360, 3400, 131),))
    write_clip("jam", 0.277, jam, ((500, 3910, 151),))
    write_clip("hurt", 0.141, hurt, ((1200, 5700, 271), (330, 1740, 287)))
    write_clip("guard", 0.520, guard, ((440, 3600, 113),), fade=0.060)
    write_clip("shatter", 0.234, shatter, ((1800, 6900, 119), (230, 1480, 127)))
    write_clip("verdict-right", 0.176, verdict_right, ((450, 1900, 71),))
    write_clip("verdict-wrong", 0.124, verdict_wrong, ((160, 1400, 73),))
    write_clip("return-card", 0.116, return_card, ((400, 2600, 83), (580, 3300, 89)))
    write_clip("route", 0.196, route, ((330, 1650, 97),))
    write_clip("purchase", 0.236, purchase, ())
    write_clip("relic", 0.328, relic, (), fade=0.062)
