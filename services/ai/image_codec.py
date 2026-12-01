"""Shared RGB565 big-endian QVGA (320x240) frame codec.

Used by the bridge service, unit tests, mock camera, and (later) training scripts.
"""

from __future__ import annotations

import numpy as np

FRAME_WIDTH = 320
FRAME_HEIGHT = 240
FRAME_BYTES = FRAME_WIDTH * FRAME_HEIGHT * 2  # 153,600 bytes


def decode_rgb565_qvga(raw_bytes: bytes) -> np.ndarray:
    """Verify exact 153,600-byte size and decode big-endian RGB565 QVGA to BGR uint8 (240, 320, 3)."""
    if not isinstance(raw_bytes, (bytes, bytearray, memoryview)):
        raise TypeError("raw_bytes must be a bytes-like object")

    buf = memoryview(raw_bytes)
    if len(buf) != FRAME_BYTES:
        raise ValueError(
            f"Invalid RGB565 QVGA frame size: expected {FRAME_BYTES} bytes, got {len(buf)}"
        )

    pixels = np.frombuffer(buf, dtype=">u2").reshape((FRAME_HEIGHT, FRAME_WIDTH))
    r5 = (pixels >> 11) & 0x1F
    g6 = (pixels >> 5) & 0x3F
    b5 = pixels & 0x1F

    # Bit-replicate MSBs into LSBs so max values map cleanly to 255
    r8 = ((r5 << 3) | (r5 >> 2)).astype(np.uint8)
    g8 = ((g6 << 2) | (g6 >> 4)).astype(np.uint8)
    b8 = ((b5 << 3) | (b5 >> 2)).astype(np.uint8)

    return np.stack((b8, g8, r8), axis=-1)


def encode_bgr_to_rgb565_be(bgr_frame: np.ndarray) -> bytes:
    """Encode a (240, 320, 3) BGR uint8 image to big-endian RGB565 bytes (153,600 bytes)."""
    if bgr_frame.shape != (FRAME_HEIGHT, FRAME_WIDTH, 3):
        raise ValueError(
            f"Expected shape ({FRAME_HEIGHT}, {FRAME_WIDTH}, 3), got {bgr_frame.shape}"
        )
    b = bgr_frame[:, :, 0].astype(np.uint16)
    g = bgr_frame[:, :, 1].astype(np.uint16)
    r = bgr_frame[:, :, 2].astype(np.uint16)
    rgb565 = ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3)
    return rgb565.astype(">u2").tobytes()
