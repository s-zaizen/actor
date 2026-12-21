// PNG frames to an animated GIF, with nothing but Node:  node gif.mjs <frames-dir> <out.gif> <frames a second> [shrink by]
// One palette for the whole film, no dithering, and of each frame only what changed since the one before: a page that
// mostly stands still is then a few kilobytes a frame.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'

const [dir, out, rate, shrinkBy = '2'] = process.argv.slice(2)
const fps = Number(rate), shrink = Number(shrinkBy)
const files = readdirSync(dir).filter(name => /^f\d+\.png$/.test(name)).sort()

/** A PNG as Chrome writes one (8 bits a channel, RGB or RGBA, not interlaced) to its pixels, three bytes each. */
function decode(file) {
  const png = readFileSync(file)
  let at = 8, width = 0, height = 0, channels = 3
  const data = []
  while (at < png.length) {
    const length = png.readUInt32BE(at), type = png.toString('latin1', at + 4, at + 8)
    if (type === 'IHDR') {
      width = png.readUInt32BE(at + 8)
      height = png.readUInt32BE(at + 12)
      const [depth, colour, , , interlace] = png.subarray(at + 16, at + 21)
      if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace) throw new Error(`${file}: a kind of PNG this does not read`)
      channels = colour === 6 ? 4 : 3
    }
    if (type === 'IDAT') data.push(png.subarray(at + 8, at + 8 + length))
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(data)), stride = width * channels, pixels = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], from = y * (stride + 1) + 1, to = y * stride
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? pixels[to + x - channels] : 0, b = y ? pixels[to + x - stride] : 0, c = x >= channels && y ? pixels[to + x - stride - channels] : 0
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
      const predicted = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      pixels[to + x] = (raw[from + x] + predicted) & 255
    }
  }
  // Shrunk by averaging squares of pixels, which keeps small text readable.
  const w = Math.floor(width / shrink), h = Math.floor(height / shrink), small = Buffer.alloc(w * h * 3), area = shrink * shrink
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let channel = 0; channel < 3; channel++) {
        let sum = 0
        for (let dy = 0; dy < shrink; dy++) for (let dx = 0; dx < shrink; dx++) sum += pixels[((y * shrink + dy) * width + x * shrink + dx) * channels + channel]
        small[(y * w + x) * 3 + channel] = Math.round(sum / area)
      }
  return { width: w, height: h, pixels: small }
}

// The palette: the colours of every eighth frame, counted in cells of the colour cube and cut at the median until there are 255.
const key = (r, g, b) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
const seen = new Map()
for (let n = 0; n < files.length; n += 8) {
  const { pixels } = decode(join(dir, files[n]))
  for (let i = 0; i < pixels.length; i += 3) {
    const cell = key(pixels[i], pixels[i + 1], pixels[i + 2])
    const held = seen.get(cell)
    if (held) (held[0]++, (held[1] += pixels[i]), (held[2] += pixels[i + 1]), (held[3] += pixels[i + 2]))
    else seen.set(cell, [1, pixels[i], pixels[i + 1], pixels[i + 2]])
  }
}
let boxes = [[...seen.values()].map(([count, r, g, b]) => ({ count, c: [r / count, g / count, b / count] }))]
while (boxes.length < 255) {
  // The box that spreads widest, weighted by how many pixels it holds, is cut in two along that spread.
  let best = -1, most = 0, axis = 0
  boxes.forEach((box, n) => {
    if (box.length < 2) return
    for (let channel = 0; channel < 3; channel++) {
      let low = 255, high = 0, weight = 0
      for (const entry of box) (low = Math.min(low, entry.c[channel]), (high = Math.max(high, entry.c[channel])), (weight += entry.count))
      const spread = (high - low) * Math.sqrt(weight)
      if (spread > most) (most = spread), (best = n), (axis = channel)
    }
  })
  if (best === -1) break
  const box = boxes[best].sort((a, b) => a.c[axis] - b.c[axis])
  const half = box.reduce((sum, entry) => sum + entry.count, 0) / 2
  let cut = 0, sum = 0
  while (cut < box.length - 1 && sum + box[cut].count <= half) sum += box[cut++].count
  cut = Math.max(1, cut)
  boxes.splice(best, 1, box.slice(0, cut), box.slice(cut))
}
const palette = boxes.map(box => {
  const count = box.reduce((sum, entry) => sum + entry.count, 0)
  return [0, 1, 2].map(channel => Math.round(box.reduce((sum, entry) => sum + entry.c[channel] * entry.count, 0) / count))
})
const SAME = 255
const nearest = new Map()
const indexOf = (r, g, b) => {
  const cell = (r << 16) | (g << 8) | b
  let found = nearest.get(cell)
  if (found === undefined) {
    let least = Infinity
    palette.forEach(([pr, pg, pb], n) => {
      const far = (pr - r) ** 2 + (pg - g) ** 2 + (pb - b) ** 2
      if (far < least) (least = far), (found = n)
    })
    nearest.set(cell, found)
  }
  return found
}

/** GIF's own LZW over colour indices of eight bits, as data sub-blocks. */
function packed(indices) {
  const bytes = []
  let block = [], buffer = 0, bits = 0
  const put = (code, size) => {
    buffer |= code << bits
    bits += size
    while (bits >= 8) {
      block.push(buffer & 255)
      buffer >>>= 8
      bits -= 8
      if (block.length === 255) (bytes.push(255, ...block), (block = []))
    }
  }
  const CLEAR = 256, END = 257
  let table = new Map(), next = 258, size = 9
  put(CLEAR, size)
  let prefix = indices[0]
  for (let n = 1; n < indices.length; n++) {
    const byte = indices[n], joined = (prefix << 8) | byte, known = table.get(joined)
    if (known !== undefined) {
      prefix = known
      continue
    }
    put(prefix, size)
    if (next === 4096) {
      put(CLEAR, size)
      table = new Map()
      next = 258
      size = 9
    } else {
      table.set(joined, next)
      if (next === 1 << size) size++
      next++
    }
    prefix = byte
  }
  put(prefix, size)
  put(END, size)
  if (bits > 0) block.push(buffer & 255)
  if (block.length) bytes.push(block.length, ...block)
  bytes.push(0)
  return Buffer.from(bytes)
}

const parts = []
const word = value => Buffer.from([value & 255, value >> 8])
let before, width = 0, height = 0, held = 0
const delay = Math.round(100 / fps)
const frames = []
for (const [n, name] of files.entries()) {
  const frame = decode(join(dir, name))
  ;({ width, height } = frame)
  const indices = new Uint8Array(width * height)
  for (let i = 0; i < indices.length; i++) indices[i] = indexOf(frame.pixels[i * 3], frame.pixels[i * 3 + 1], frame.pixels[i * 3 + 2])
  // What changed, as the smallest box around it; within the box, what did not change is left see-through.
  let left = width, top = height, right = -1, bottom = -1
  if (before)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        if (indices[y * width + x] !== before[y * width + x]) (left = Math.min(left, x)), (right = Math.max(right, x)), (top = Math.min(top, y)), (bottom = Math.max(bottom, y))
  if (!before) (left = 0), (top = 0), (right = width - 1), (bottom = height - 1)
  if (right < 0) {
    // Nothing changed: the frame before is shown that much longer.
    frames.at(-1).delay += delay
    held++
    continue
  }
  const w = right - left + 1, h = bottom - top + 1, part = new Uint8Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const at = (top + y) * width + left + x
      part[y * w + x] = before && indices[at] === before[at] ? SAME : indices[at]
    }
  frames.push({ left, top, w, h, delay, data: packed(part), see: Boolean(before) })
  before = indices
  if (n % 60 === 0) console.log(`${n} / ${files.length}`)
}
parts.push(Buffer.from('GIF89a', 'latin1'), word(width), word(height), Buffer.from([0xf7, 0, 0]))
const table = Buffer.alloc(768)
palette.forEach(([r, g, b], n) => table.set([r, g, b], n * 3))
parts.push(table, Buffer.from([0x21, 0xff, 11]), Buffer.from('NETSCAPE2.0', 'latin1'), Buffer.from([3, 1, 0, 0, 0]))
for (const frame of frames)
  parts.push(
    // Left as it is when the next frame comes; index 255 is see-through in every frame but the first.
    Buffer.from([0x21, 0xf9, 4, (1 << 2) | (frame.see ? 1 : 0)]), word(frame.delay), Buffer.from([SAME, 0]),
    Buffer.from([0x2c]), word(frame.left), word(frame.top), word(frame.w), word(frame.h), Buffer.from([0, 8]),
    frame.data,
  )
parts.push(Buffer.from([0x3b]))
writeFileSync(out, Buffer.concat(parts))
console.log(`${out}: ${frames.length} frames (${held} more held), ${width}x${height}, ${palette.length} colours, ${(Buffer.concat(parts).length / 1e6).toFixed(2)} MB`)
