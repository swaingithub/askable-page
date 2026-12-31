"""Writes the one WebAssembly function that the search model needs: many dot products.

rows(w, x, y, rows, cols): y[r] = w[r * cols ...] . x, for columns in steps of 16.
"""
import base64
def leb(n):
    out = b""
    while True:
        byte, n = n & 127, n >> 7
        if not n: return out + bytes([byte])
        out += bytes([byte | 128])
def sleb(n):
    out = b""
    while True:
        byte = n & 127; n >>= 7
        if (n == 0 and not byte & 64) or (n == -1 and byte & 64): return out + bytes([byte])
        out += bytes([byte | 128])
get = lambda i: b"\x20" + leb(i)
put = lambda i: b"\x21" + leb(i)
tee = lambda i: b"\x22" + leb(i)
num = lambda n: b"\x41" + sleb(n)
simd = lambda op: b"\xfd" + leb(op)
load = lambda at: simd(0) + leb(2) + leb(at)
ADD, MUL, FADD, FMUL = b"\x6a", b"\x6c", simd(0xE4), simd(0xE6)
W, X, Y, ROWS, COLS, P, END, A = 0, 1, 2, 3, 4, 5, 6, 7
zero = simd(12) + bytes(16)
body = b"\x03\x40" + b"".join(zero + put(A + k) for k in range(4))
body += get(X) + put(P) + get(X) + get(COLS) + num(4) + MUL + ADD + put(END)
body += b"\x03\x40"
for k in range(4): body += get(A + k) + get(W) + load(16 * k) + get(P) + load(16 * k) + FMUL + FADD + put(A + k)
body += get(W) + num(64) + ADD + put(W) + get(P) + num(64) + ADD + tee(P) + get(END) + b"\x49" + b"\x0d\x00" + b"\x0b"
body += get(Y) + get(A) + get(A + 1) + FADD + get(A + 2) + get(A + 3) + FADD + FADD + put(A)
lane = lambda k: get(A) + simd(31) + bytes([k])
body += lane(0) + lane(1) + b"\x92" + lane(2) + lane(3) + b"\x92" + b"\x92" + b"\x38\x02\x00"
body += get(Y) + num(4) + ADD + put(Y) + get(ROWS) + num(1) + b"\x6b" + tee(ROWS) + b"\x0d\x00" + b"\x0b"
code = leb(2) + leb(2) + b"\x7f" + leb(4) + b"\x7b" + body + b"\x0b"
part = lambda kind, data: bytes([kind]) + leb(len(data)) + data
name = lambda text: leb(len(text)) + text.encode()
module = b"\0asm\1\0\0\0" + part(1, b"\1\x60\5\x7f\x7f\x7f\x7f\x7f\0") + part(2, b"\1" + name("m") + name("m") + b"\2\0\1") + part(3, b"\1\0") + part(7, b"\1" + name("rows") + b"\0\0") + part(10, b"\1" + leb(len(code)) + code)
if __name__ == "__main__": print(base64.b64encode(module).decode())
