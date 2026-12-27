import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { STEPS, anchored, fitted, held, inView, nearest, stepped } from "../src/features/task/record/viewer.ts"

describe("fitted", () => {
  it("is the scale at which the whole picture is inside the box, held by the side that is tighter", () => {
    assert.equal(fitted({ width: 1440, height: 900 }, { width: 720, height: 900 }), 0.5)
    assert.equal(fitted({ width: 390, height: 844 }, { width: 1000, height: 422 }), 0.5)
  })

  it("never blows a small picture up, and is 1 while a size is not known", () => {
    assert.equal(fitted({ width: 200, height: 100 }, { width: 1000, height: 800 }), 1)
    assert.equal(fitted({ width: 0, height: 0 }, { width: 1000, height: 800 }), 1)
    assert.equal(fitted({ width: 1440, height: 900 }, { width: 0, height: 0 }), 1)
  })
})

describe("stepped", () => {
  it("goes to the next step above or below, also from a scale that is none of the steps", () => {
    assert.equal(stepped(1, 1), 1.5)
    assert.equal(stepped(1, -1), 0.75)
    assert.equal(stepped(0.58, 1), 0.67)
    assert.equal(stepped(0.58, -1), 0.5)
  })

  it("takes a scale a hair beside a step for that step", () => {
    assert.equal(stepped(0.5000001, -1), 0.33)
    assert.equal(stepped(0.4999999, 1), 0.67)
  })

  it("stays at either end", () => {
    assert.equal(stepped(STEPS.at(-1)!, 1), STEPS.at(-1))
    assert.equal(stepped(STEPS[0], -1), STEPS[0])
    assert.deepEqual([held(9), held(0.01), held(1.2)], [STEPS.at(-1), STEPS[0], 1.2])
  })
})

describe("anchored", () => {
  it("keeps the point of the picture under the pointer where it was", () => {
    // The point 300 px into the view of a picture scrolled by 100 is 400 px into the picture; at twice the scale it
    // is 800 px in, and stays under the pointer when the view starts at 500.
    assert.deepEqual(anchored({ x: 100, y: 40 }, { x: 300, y: 60 }, 1, 2), { x: 500, y: 140 })
    assert.deepEqual(anchored({ x: 500, y: 140 }, { x: 300, y: 60 }, 2, 1), { x: 100, y: 40 })
  })

  it("does not scroll before the start", () => {
    assert.deepEqual(anchored({ x: 0, y: 0 }, { x: 400, y: 300 }, 1, 0.5), { x: 0, y: 0 })
  })
})

describe("nearest", () => {
  it("is the picture the row rests nearest to, and one of those there are", () => {
    assert.equal(nearest(0, 800, 5), 0)
    assert.equal(nearest(1190, 800, 5), 1)
    assert.equal(nearest(1210, 800, 5), 2)
    assert.equal(nearest(99_999, 800, 5), 4)
    assert.equal(nearest(-40, 800, 5), 0)
    assert.equal(nearest(400, 0, 5), 0)
  })
})

describe("inView", () => {
  it("is nothing when the view shows the whole picture", () => {
    assert.equal(inView({ x: 0, y: 0 }, { width: 1000, height: 600 }, { width: 800, height: 500 }), undefined)
    assert.equal(inView({ x: 0, y: 0 }, { width: 1000, height: 600 }, { width: 1000.6, height: 600 }), undefined)
  })

  it("is the part in view as fractions of the picture", () => {
    assert.deepEqual(inView({ x: 500, y: 250 }, { width: 1000, height: 500 }, { width: 2000, height: 1000 }), {
      left: 0.25,
      top: 0.25,
      width: 0.5,
      height: 0.5,
    })
  })

  it("stays inside the picture, and spans a side the view is longer than", () => {
    assert.deepEqual(inView({ x: 5000, y: 0 }, { width: 1000, height: 900 }, { width: 2000, height: 450 }), { left: 0.5, top: 0, width: 0.5, height: 1 })
  })
})
