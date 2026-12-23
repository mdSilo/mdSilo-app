// What pdf.js needs and Safari before 17.4 (macOS 11 to 13, iOS 16) lacks: its
// legacy build is for Safari 18 and later since pdf.js 6. For the page and the
// worker, each has its own globals.
//
// Safari 16.4 is the least for the PDF reader: pdf.js has static blocks of
// classes (ES2022), which the versions before can not even parse. No polyfill
// helps there; the rest of the app and the other formats do without.

// not enumerable, as the methods built in
const define = (object, name, value) => {
    if (!(name in object)) Object.defineProperty(object, name, {
        value, writable: true, configurable: true,
    })
}

define(Promise, 'withResolvers', function withResolvers() {
    let resolve, reject
    const promise = new this((res, rej) => {
        resolve = res
        reject = rej
    })
    return { promise, resolve, reject }
})

// The old buffer is not detached, as it should be: pdf.js drops it anyway
define(ArrayBuffer.prototype, 'transferToFixedLength', function transferToFixedLength(length = this.byteLength) {
    const buffer = new ArrayBuffer(length)
    const size = Math.min(length, this.byteLength)
    new Uint8Array(buffer).set(new Uint8Array(this, 0, size))
    return buffer
})
