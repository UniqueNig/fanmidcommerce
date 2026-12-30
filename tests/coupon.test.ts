import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  couponFindOne: vi.fn(),
}));

vi.mock("@/src/lib/db", () => ({ connectDB: vi.fn() }));
vi.mock("@/src/models/Coupon", () => ({ default: { findOne: mocks.couponFindOne } }));
vi.mock("server-only", () => ({}));

const { evaluateCoupon } = await import("@/src/lib/coupon");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("evaluateCoupon", () => {
  it("applies a percent discount for a valid coupon", async () => {
    mocks.couponFindOne.mockResolvedValue({
      code: "SAVE10",
      active: true,
      type: "percent",
      value: 10,
      minSubtotal: 0,
      expiresAt: null,
    });
    const result = await evaluateCoupon("save10", 10000);
    expect(result.ok).toBe(true);
    expect(result.discount).toBe(1000);
  });

  it("applies a fixed discount, capped at the subtotal", async () => {
    mocks.couponFindOne.mockResolvedValue({
      code: "FIVEK",
      active: true,
      type: "fixed",
      value: 5000,
      minSubtotal: 0,
      expiresAt: null,
    });
    const result = await evaluateCoupon("FIVEK", 3000); // discount would exceed subtotal
    expect(result.ok).toBe(true);
    expect(result.discount).toBe(3000); // capped, never negative total
  });

  it("rejects an unknown coupon code", async () => {
    mocks.couponFindOne.mockResolvedValue(null);
    const result = await evaluateCoupon("NOPE", 10000);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Invalid coupon/);
  });

  it("rejects an inactive coupon", async () => {
    mocks.couponFindOne.mockResolvedValue({
      code: "OLD", active: false, type: "percent", value: 10, minSubtotal: 0, expiresAt: null,
    });
    const result = await evaluateCoupon("OLD", 10000);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/no longer active/);
  });

  it("rejects an expired coupon", async () => {
    mocks.couponFindOne.mockResolvedValue({
      code: "EXPIRED",
      active: true,
      type: "percent",
      value: 10,
      minSubtotal: 0,
      expiresAt: new Date(Date.now() - 1000 * 60 * 60 * 24), // yesterday
    });
    const result = await evaluateCoupon("EXPIRED", 10000);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/expired/);
  });

  it("rejects a coupon when the subtotal is below the required minimum", async () => {
    mocks.couponFindOne.mockResolvedValue({
      code: "BIGORDER",
      active: true,
      type: "fixed",
      value: 1000,
      minSubtotal: 20000,
      expiresAt: null,
    });
    const result = await evaluateCoupon("BIGORDER", 5000);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Spend at least/);
  });

  // NOTE: "over the usage limit" was requested in the test plan, but the
  // Coupon model (src/models/Coupon.ts) and evaluateCoupon() have no usage-count
  // or usage-limit field at all — a coupon can be reused an unlimited number of
  // times by anyone. There's nothing to test here because the feature doesn't
  // exist yet. Flagged to the user instead of inventing a schema/logic change
  // for this task (see the chat summary).
});
