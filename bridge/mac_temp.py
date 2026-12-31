"""The Mac's processor temperature in °C, printed; nothing when it can't be read.

A program of its own (bridge/sysinfo.py runs it), because the only reading a Mac gives without
root is a private IOKit call: Apple may change it, and a wrong call through ctypes takes the
whole process down. Here that costs one reading, never the bridge.

The sensors are the "PMU tdie" ones (seen on an M3 Pro) and, by name, the older chips' "ACC MTR"
ones. An Intel Mac has neither and prints nothing."""

import ctypes
import ctypes.util

PAGE, USAGE, TEMPERATURE = 0xFF00, 5, 15        # Apple's own HID page, its temperature sensors
P = ctypes.c_void_p


def read() -> "float | None":
    cf = ctypes.CDLL(ctypes.util.find_library("CoreFoundation"))
    io = ctypes.CDLL(ctypes.util.find_library("IOKit"))

    def fn(lib, name, result, *args):
        f = getattr(lib, name)
        f.restype, f.argtypes = result, args
        return f

    text = fn(cf, "CFStringCreateWithCString", P, P, ctypes.c_char_p, ctypes.c_uint32)
    number = fn(cf, "CFNumberCreate", P, P, ctypes.c_long, P)
    table = fn(cf, "CFDictionaryCreate", P, P, P, P, ctypes.c_long, P, P)
    count = fn(cf, "CFArrayGetCount", ctypes.c_long, P)
    item = fn(cf, "CFArrayGetValueAtIndex", P, P, ctypes.c_long)
    spell = fn(cf, "CFStringGetCString", ctypes.c_bool, P, ctypes.c_char_p, ctypes.c_long, ctypes.c_uint32)
    client = fn(io, "IOHIDEventSystemClientCreate", P, P)
    match = fn(io, "IOHIDEventSystemClientSetMatching", ctypes.c_int, P, P)
    services = fn(io, "IOHIDEventSystemClientCopyServices", P, P)
    prop = fn(io, "IOHIDServiceClientCopyProperty", P, P, P)
    event = fn(io, "IOHIDServiceClientCopyEvent", P, P, ctypes.c_int64, ctypes.c_int32, ctypes.c_int64)
    value = fn(io, "IOHIDEventGetFloatValue", ctypes.c_double, P, ctypes.c_int32)

    utf8 = 0x08000100
    keys = (P * 2)(text(None, b"PrimaryUsagePage", utf8), text(None, b"PrimaryUsage", utf8))
    vals = (P * 2)(*(number(None, 3, ctypes.byref(ctypes.c_int32(n))) for n in (PAGE, USAGE)))   # 3: SInt32
    of = [ctypes.addressof(ctypes.c_char.in_dll(cf, f"kCFTypeDictionary{k}CallBacks")) for k in ("Key", "Value")]
    system = client(None)
    if not system:
        return None
    match(system, table(None, keys, vals, 2, *of))
    found = services(system)
    product, hottest = text(None, b"Product", utf8), None
    for i in range(count(found) if found else 0):
        one = item(found, i)
        name, buf = prop(one, product), ctypes.create_string_buffer(128)
        if not name or not spell(name, buf, 128, utf8):
            continue
        if b"tdie" not in buf.value and b"ACC MTR" not in buf.value:
            continue
        got = event(one, TEMPERATURE, 0, 0)
        t = value(got, TEMPERATURE << 16) if got else 0.0
        if 0 < t < 130 and (hottest is None or t > hottest):
            hottest = t
    return hottest


if __name__ == "__main__":
    t = read()
    if t is not None:
        print(round(t, 1))
