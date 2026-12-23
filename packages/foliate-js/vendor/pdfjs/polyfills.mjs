// What pdf.js needs and Safari before 17.4 (macOS 11 to 13, iOS 16) lacks: its
// legacy build is for Safari 18 and later since pdf.js 6. For the page and the
// worker, each has its own globals.

Promise.withResolvers ??= function () {
    let resolve, reject
    const promise = new this((res, rej) => {
        resolve = res
        reject = rej
    })
    return { promise, resolve, reject }
}

// The old buffer is not detached, as it should be: pdf.js drops it anyway
ArrayBuffer.prototype.transferToFixedLength ??= function (length = this.byteLength) {
    const buffer = new ArrayBuffer(length)
    const size = Math.min(length, this.byteLength)
    new Uint8Array(buffer).set(new Uint8Array(this, 0, size))
    return buffer
}
