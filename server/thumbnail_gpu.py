"""Optional OpenCL prefilter for slide thumbnails; never alters the source or OCR input.

Windows drivers already ship the OpenCL loader. Process-local handles live for
one import burst; small pages and machines without a GPU use Pillow directly.
"""

import atexit
import ctypes as c
import logging
import os
from threading import Lock

from PIL import Image

log = logging.getLogger(__name__)
P, Int, U, Z, B = c.c_void_p, c.c_int32, c.c_uint32, c.c_size_t, c.c_uint64
CL_DEVICE_TYPE_GPU = 4
CL_DEVICE_NAME = 0x102B
CL_MEM_WRITE_ONLY, CL_MEM_READ_ONLY = 2, 4
# Pillow's fixed-point 3x3 reducer rounds up at remainder 6, not 5.
# Match it before the final 2:1 Lanczos pass.
KERNEL = b"""
__kernel void area3(__global const uchar *input, __global uchar *output) {
    int x = get_global_id(0), y = get_global_id(1), width = get_global_size(0);
    uint3 sum = (uint3)(0);
    for (int dy=0; dy<3; ++dy) {
        int i = (3*y + dy) * (3*width) + 3*x;
        for (int dx=0; dx<3; ++dx) sum += convert_uint3(vload3(i+dx, input));
    }
    vstore3(convert_uchar3((sum+3u)/9u), y*width+x, output);
}
"""


def check(code):
    if code:
        raise OSError(f"OpenCL: {code}")


class Prefilter:
    def __init__(self):
        self.handles = []
        # Only load from System32, never the upload or application directory.
        self.dll = c.WinDLL("OpenCL.dll", winmode=0x800)
        try:
            self.setup()
        except Exception:
            self.close()
            raise

    def function(self, name, *args, result=Int):
        fn = getattr(self.dll, "cl" + name)
        fn.argtypes = args
        fn.restype = result
        return fn

    def create(self, name, types, *args, release=None):
        error = Int()
        fn = self.function("Create" + name, *types, P, result=P)
        handle = P(fn(*args, c.byref(error)))
        check(error.value)
        if not handle:
            raise OSError("OpenCL: no " + name)
        self.handles.append((self.function("Release" + (release or name), P), handle))
        return handle

    def setup(self):
        platforms = (P * 16)()
        count = U()
        check(self.function("GetPlatformIDs", U, P, P)(len(platforms), platforms, c.byref(count)))
        device = P()
        for platform in platforms[: count.value]:
            if not self.function("GetDeviceIDs", P, B, U, P, P)(
                platform, CL_DEVICE_TYPE_GPU, 1, c.byref(device), None
            ):
                break
        else:
            raise OSError("OpenCL: no GPU")
        label = c.create_string_buffer(256)
        check(self.function("GetDeviceInfo", P, U, Z, P, P)(device, CL_DEVICE_NAME, len(label), label, None))
        self.name = label.value.decode("utf-8", errors="replace").strip()
        ctx = self.create("Context", (P, U, P, P, P), None, 1, c.byref(device), None, None)
        self.queue = self.create("CommandQueue", (P, P, B), ctx, device, 0)
        source = c.c_char_p(KERNEL)
        program = self.create(
            "ProgramWithSource", (P, U, P, P), ctx, 1, c.byref(source), None, release="Program"
        )
        check(self.function("BuildProgram", P, U, P, P, P, P)(program, 0, None, None, None, None))
        self.kernel = self.create("Kernel", (P, c.c_char_p), program, b"area3")
        limit = 1920 * 1920 * 3
        self.src = self.create(
            "Buffer", (P, B, Z, P), ctx, CL_MEM_READ_ONLY, limit, None, release="MemObject"
        )
        self.dst = self.create(
            "Buffer", (P, B, Z, P), ctx, CL_MEM_WRITE_ONLY, limit // 9, None, release="MemObject"
        )
        for i, value in enumerate((self.src, self.dst)):
            check(self.function("SetKernelArg", P, U, Z, P)(self.kernel, i, c.sizeof(P), c.byref(value)))
        self.write = self.function("EnqueueWriteBuffer", P, P, U, Z, Z, P, U, P, P)
        self.run = self.function("EnqueueNDRangeKernel", P, P, U, P, P, P, U, P, P)
        self.read = self.function("EnqueueReadBuffer", P, P, U, Z, Z, P, U, P, P)

    def apply(self, pix):
        w, h = pix.width // 3, pix.height // 3
        data = c.create_string_buffer(w * h * 3)
        check(self.write(self.queue, self.src, 1, 0, len(data) * 9, pix.samples_ptr, 0, None, None))
        check(self.run(self.queue, self.kernel, 2, None, (Z * 2)(w, h), None, 0, None, None))
        check(self.read(self.queue, self.dst, 1, 0, len(data), data, 0, None, None))
        return Image.frombytes("RGB", (w, h), data.raw)

    def close(self):
        while self.handles:
            release, handle = self.handles.pop()
            release(handle)


_lock = Lock()
_engine = None
_enabled = os.name == "nt" and os.environ.get("LECTURELENS_GPU", "auto").lower() not in {"off", "0", "cpu"}
pages = 0
device = ""


def disable():
    global _enabled
    _enabled = False


def reduce(pix):
    global _engine, _enabled, pages, device
    w, h = pix.width, pix.height
    if (
        not _enabled
        or max(w, h) != 1920
        or min(w, h) < 900
        or w % 6
        or h % 6
        or pix.n != 3
        or pix.stride != w * 3
    ):
        return None
    with _lock:
        if not _enabled:
            return None
        try:
            if _engine is None:
                _engine = Prefilter()
                atexit.register(_engine.close)
            preview = _engine.apply(pix)
            device = _engine.name
            pages += 1
            return preview
        except (AttributeError, OSError, ValueError) as exc:
            _enabled = False
            log.info("GPU thumbnail prefilter unavailable, using Pillow: %s", exc)
            return None
