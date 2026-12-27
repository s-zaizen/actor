/**
 * The arithmetic of the pictures' viewer (`shots.tsx`): how large a picture is shown, where the view rests after
 * that changed, which picture a row of them rests at, and what part of a picture is in view. It is kept apart
 * from the component, which a test cannot load.
 */

export interface Size {
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

/** The sizes a picture is stepped through, as parts of its own size. */
export const STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2, 3, 4]

/** The scale at which a picture is whole inside a box, and never more than its own size: a small picture is not blown up. */
export function fitted(picture: Size, box: Size): number {
  if (picture.width <= 0 || picture.height <= 0 || box.width <= 0 || box.height <= 0) return 1
  return Math.min(1, box.width / picture.width, box.height / picture.height)
}

/** The next step above or below a scale; at either end, that end. */
export function stepped(scale: number, direction: 1 | -1): number {
  // A scale that came out of a division may be a hair beside the step it stands for.
  const near = 0.005
  if (direction > 0) return STEPS.find(step => step > scale + near) ?? STEPS.at(-1)!
  return STEPS.findLast(step => step < scale - near) ?? STEPS[0]
}

/** A scale held to what the steps span. */
export const held = (scale: number): number => Math.min(STEPS.at(-1)!, Math.max(STEPS[0], scale))

/**
 * Where a view is scrolled to after its picture's scale changed, so that the point of the picture under `at`
 * (counted from the view's corner) is still under it. A view cannot be scrolled before its start.
 */
export function anchored(scroll: Point, at: Point, from: number, to: number): Point {
  const move = (offset: number, pointer: number) => Math.max(0, ((offset + pointer) * to) / from - pointer)
  return { x: move(scroll.x, at.x), y: move(scroll.y, at.y) }
}

/** The picture a row of them rests nearest to, where each is as wide as the row's view. */
export function nearest(offset: number, width: number, count: number): number {
  if (width <= 0 || count <= 0) return 0
  return Math.min(count - 1, Math.max(0, Math.round(offset / width)))
}

/**
 * The part of a picture a view shows, as fractions of the picture: what the small map of it frames. Undefined
 * when the view shows all of it, and there is nothing to frame.
 */
export function inView(scroll: Point, box: Size, picture: Size): { left: number; top: number; width: number; height: number } | undefined {
  if (picture.width <= 0 || picture.height <= 0) return undefined
  // A pixel of slack: sizes are rounded on their way to the screen.
  if (picture.width <= box.width + 1 && picture.height <= box.height + 1) return undefined
  const part = (offset: number, view: number, whole: number) => {
    const size = Math.min(1, view / whole)
    return { from: Math.min(1 - size, Math.max(0, offset / whole)), size }
  }
  const across = part(scroll.x, box.width, picture.width)
  const down = part(scroll.y, box.height, picture.height)
  return { left: across.from, top: down.from, width: across.size, height: down.size }
}
