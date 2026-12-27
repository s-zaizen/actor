import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { setLanguage } from "../src/i18n.ts"
import { cost, duration, price, shortDate, size, timeAgo, tokenCount } from "../src/lib/format.ts"

const NOW = Date.parse("2026-06-15T12:00:00.000Z")
/** The time `seconds` before NOW, written as the server writes times; a negative number is a time after it. */
const before = (seconds: number) => new Date(NOW - seconds * 1000).toISOString()

describe("timeAgo", () => {
  it("says how long ago in the largest unit that fits, days being the largest", () => {
    setLanguage("en")
    assert.equal(timeAgo(before(5 * 60), NOW), "5 minutes ago")
    assert.equal(timeAgo(before(3 * 3600), NOW), "3 hours ago")
    assert.equal(timeAgo(before(2 * 86400), NOW), "2 days ago")
    assert.equal(timeAgo(before(400 * 86400), NOW), "400 days ago")
  })

  it("calls anything under a minute just now", () => {
    setLanguage("en")
    assert.equal(timeAgo(before(0), NOW), "just now")
    assert.equal(timeAgo(before(59), NOW), "just now")
    assert.equal(timeAgo(before(60), NOW), "1 minute ago")
  })

  it("rounds to the nearest whole unit", () => {
    setLanguage("en")
    assert.equal(timeAgo(before(80 * 60), NOW), "1 hour ago")
    assert.equal(timeAgo(before(100 * 60), NOW), "2 hours ago")
  })

  it("goes to the next unit where rounding fills the smaller one", () => {
    setLanguage("en")
    assert.equal(timeAgo(before(59 * 60 + 29), NOW), "59 minutes ago")
    assert.equal(timeAgo(before(59 * 60 + 31), NOW), "1 hour ago")
    assert.equal(timeAgo(before(23 * 3600 + 29 * 60), NOW), "23 hours ago")
    assert.equal(timeAgo(before(23 * 3600 + 31 * 60), NOW), "yesterday")
  })

  it("says yesterday and tomorrow for a day either way, and how long until a time still to come", () => {
    setLanguage("en")
    assert.equal(timeAgo(before(86400), NOW), "yesterday")
    assert.equal(timeAgo(before(-86400), NOW), "tomorrow")
    assert.equal(timeAgo(before(-5 * 60), NOW), "in 5 minutes")
  })

  it("speaks the language in use", () => {
    setLanguage("ja")
    assert.equal(timeAgo(before(30), NOW), "たった今")
    assert.equal(timeAgo(before(5 * 60), NOW), "5 分前")
    assert.equal(timeAgo(before(86400), NOW), "昨日")
    assert.equal(timeAgo(before(-2 * 3600), NOW), "2 時間後")
    setLanguage("en")
    assert.equal(timeAgo(before(5 * 60), NOW), "5 minutes ago")
  })
})

describe("duration", () => {
  it("writes seconds under a minute, minutes and seconds under an hour, and hours and minutes from there on", () => {
    setLanguage("en")
    assert.equal(duration(42_000), "42 s")
    assert.equal(duration(61_000), "1 min 01 s")
    assert.equal(duration(3_660_000), "1 h 1 min")
    // A day and more is still counted in hours.
    assert.equal(duration(25 * 3_600_000 + 60_000), "25 h 1 min")
  })

  it("rounds to the second, and counts a span that ends before it starts as none", () => {
    setLanguage("en")
    assert.equal(duration(499), "0 s")
    assert.equal(duration(500), "1 s")
    assert.equal(duration(59_500), "1 min 00 s")
    assert.equal(duration(-2000), "0 s")
  })

  it("speaks the language in use", () => {
    setLanguage("ja")
    assert.equal(duration(42_000), "42 秒")
    assert.equal(duration(61_000), "1 分 01 秒")
    assert.equal(duration(3_660_000), "1 時間 1 分")
  })
})

describe("size", () => {
  it("writes bytes in the largest unit they reach, counting 1024 to the next", () => {
    assert.equal(size(0), "0 B")
    assert.equal(size(1000), "1000 B")
    assert.equal(size(1024), "1 KB")
    assert.equal(size(1536), "2 KB")
    assert.equal(size(2 ** 20), "1 MB")
    assert.equal(size(700 * 2 ** 20), "700 MB")
  })

  it("keeps one decimal of a gigabyte under ten, where it still tells sizes apart", () => {
    assert.equal(size(2 ** 30), "1.0 GB")
    assert.equal(size(2.5 * 2 ** 30), "2.5 GB")
    assert.equal(size(10 * 2 ** 30), "10 GB")
    assert.equal(size(123.4 * 2 ** 30), "123 GB")
  })

  it("goes to the next unit where rounding fills the smaller one", () => {
    assert.equal(size(2 ** 20 - 1), "1 MB")
    assert.equal(size(2 ** 30 - 1), "1.0 GB")
    assert.equal(size(9.94 * 2 ** 30), "9.9 GB")
    assert.equal(size(9.96 * 2 ** 30), "10 GB")
  })
})

describe("cost", () => {
  it("writes dollars to the cent", () => {
    assert.equal(cost(0), "$0.00")
    assert.equal(cost(0.5), "$0.50")
    assert.equal(cost(12.3456), "$12.35")
    assert.equal(cost(1234.5), "$1234.50")
  })
})

describe("shortDate", () => {
  // A time without a zone is read as the machine's own, so the day is the same wherever the test runs.
  it("writes the month and the day, in either language", () => {
    setLanguage("en")
    assert.equal(shortDate("2026-03-05T12:00:00"), "3/5")
    setLanguage("ja")
    assert.equal(shortDate("2026-12-31T12:00:00"), "12/31")
  })
})

describe("price and tokenCount", () => {
  it("keeps the tenth of a cent of a price under ten cents, and writes any other as a cost", () => {
    assert.deepEqual([price(0.01), price(0.094), price(0.0056), price(0.25), price(3), price(0)], ["$0.01", "$0.094", "$0.006", "$0.25", "$3.00", "$0.00"])
  })

  it("counts tokens by the thousand, and by the million from where the thousands would round to one", () => {
    assert.deepEqual(
      [tokenCount(0), tokenCount(999), tokenCount(1000), tokenCount(536_800), tokenCount(999_499), tokenCount(999_500), tokenCount(12_340_000)],
      ["0", "999", "1k", "537k", "999k", "1.0M", "12.3M"],
    )
  })
})
