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
    phase = 96 * t + 112 * 0.018 * (1 - math.exp(-t / 0.018))
    body = (math.sin(math.tau * phase) + 0.31 * math.sin(math.tau * 2 * phase))
    weight = 0.52 * body * envelope(t, 0.002, 0.032)
    scrape = 0.87 * edge * envelope(t, 0.0007, 0.013)
    rasp = 0.41 * cloth * envelope(t, 0.003, 0.032)
    bite = 0.13 * (tone(1590, t) + 0.46 * tone(2517, t)) * envelope(t, 0.0008, 0.008)
    return weight + scrape + rasp + bite


def guard(t):
    # Keep the pitches; give the warm chord time to open before the light catches.
    root = 0.46 * (tone(392, t) + 0.18 * tone(784, t)) * envelope(t, 0.054, 0.176)
    fifth_at = t - 0.026
    third_at = t - 0.055
    fifth = 0.32 * tone(587.33, fifth_at) * envelope(fifth_at, 0.050, 0.145)
    third = 0.21 * tone(987.77, third_at) * envelope(third_at, 0.048, 0.115)
    light = envelope(t - 0.083, 0.032, 0.083)
    glimmer = light * (0.078 * tone(1174.66, t) + 0.033 * tone(1568, t))
    return root + fifth + third + glimmer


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
    write_clip("hurt", 0.141, hurt, ((1200, 5700, 271), (330, 1740, 287)))
    write_clip("guard", 0.520, guard, (), fade=0.060)
    write_clip("verdict-right", 0.176, verdict_right, ((450, 1900, 71),))
    write_clip("verdict-wrong", 0.124, verdict_wrong, ((160, 1400, 73),))
    write_clip("return-card", 0.116, return_card, ((400, 2600, 83), (580, 3300, 89)))
    write_clip("route", 0.196, route, ((330, 1650, 97),))
    write_clip("purchase", 0.236, purchase, ())
    write_clip("relic", 0.328, relic, (), fade=0.062)
