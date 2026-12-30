import { describe, it, expect, vi, beforeEach } from "vitest";
import { chainable } from "./helpers/chainable";

const mocks = vi.hoisted(() => ({
  orderFindOne: vi.fn(),
  orderCreate: vi.fn(),
  userFindOne: vi.fn(),
  userCreate: vi.fn(),
  userFindById: vi.fn(),
  productFind: vi.fn(),
  productUpdateOne: vi.fn(),
  productUpdateMany: vi.fn(),
  productFindOneAndUpdate: vi.fn(),
  shippingFind: vi.fn(),
  settingsFindOne: vi.fn(),
  emailSend: vi.fn(),
  evaluateCoupon: vi.fn(),
}));

vi.mock("@/src/lib/db", () => ({ connectDB: vi.fn() }));

vi.mock("@/src/models/Order", () => ({
  default: { findOne: mocks.orderFindOne, create: mocks.orderCreate },
}));

vi.mock("@/src/models/User", () => ({
  default: {
    findOne: mocks.userFindOne,
    create: mocks.userCreate,
    findById: mocks.userFindById,
  },
}));

vi.mock("@/src/models/Product", () => ({
  default: {
    find: mocks.productFind,
    updateOne: mocks.productUpdateOne,
    updateMany: mocks.productUpdateMany,
    findOneAndUpdate: mocks.productFindOneAndUpdate,
  },
}));

vi.mock("@/src/models/ShippingMethod", () => ({
  default: { find: mocks.shippingFind },
}));

vi.mock("@/src/models/Settings", () => ({
  default: { findOne: mocks.settingsFindOne },
}));

vi.mock("@/src/lib/coupon", () => ({ evaluateCoupon: mocks.evaluateCoupon }));

vi.mock("@/src/lib/emailTemplate", () => ({
  renderOrderEmail: () => "<html></html>",
  renderWelcomeEmail: () => "<html></html>",
  renderAdminOrderAlert: () => "<html></html>",
  renderOrderStatusEmail: () => "<html></html>",
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mocks.emailSend };
  },
}));

const { recomputeOrderPricing, finalizePaidOrder, reduceStockAfterPayment } =
  await import("@/src/lib/orders");

const PRODUCT = { _id: "p1", name: "Tee", price: 5000, image: "tee.png" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.productFind.mockReturnValue(chainable([PRODUCT]));
  mocks.shippingFind.mockReturnValue(chainable([{ cost: 3000 }]));
  mocks.settingsFindOne.mockResolvedValue(null);
  mocks.emailSend.mockResolvedValue({ error: null });
  mocks.orderCreate.mockResolvedValue({ _id: "o1", paymentReference: "ref-1" });
});

describe("recomputeOrderPricing", () => {
  it("builds totals from the DB, not the client", async () => {
    const pricing = await recomputeOrderPricing(
      [{ product: "p1", quantity: 2 }],
      3000,
    );
    expect(pricing.subtotal).toBe(10000);
    expect(pricing.shippingCost).toBe(3000);
    expect(pricing.totalAmount).toBe(13000);
    expect(pricing.lines[0].price).toBe(5000); // from DB, not client input
  });

  it("throws if a line item references a product that no longer exists", async () => {
    mocks.productFind.mockReturnValue(chainable([])); // nothing found
    await expect(
      recomputeOrderPricing([{ product: "missing", quantity: 1 }], 0),
    ).rejects.toThrow(/no longer available/);
  });

  it("falls back to the cheapest allowed shipping cost if the client sends an unknown one", async () => {
    mocks.shippingFind.mockReturnValue(chainable([{ cost: 3000 }, { cost: 7000 }]));
    const pricing = await recomputeOrderPricing(
      [{ product: "p1", quantity: 1 }],
      999999, // not a real shipping option
    );
    expect(pricing.shippingCost).toBe(3000);
  });
});

describe("finalizePaidOrder — amount verification", () => {
  it("creates the order when the paid amount matches the server-computed total", async () => {
    mocks.orderFindOne.mockResolvedValue(null);
    const { order, created } = await finalizePaidOrder({
      reference: "ref-1",
      paidAmountKobo: 1300000, // ₦13,000 in kobo = (10000 subtotal + 3000 shipping) * 100
      shippingAddress: { name: "A", email: "a@test.com", phone: "", address: "", city: "", state: "" },
      items: [{ product: "p1", quantity: 2 }],
      shippingCost: 3000,
      contextUserId: "u1",
    });
    expect(created).toBe(true);
    expect(order).toBeTruthy();
    expect(mocks.orderCreate).toHaveBeenCalledTimes(1);
  });

  it("rejects a paid amount that does not match the server-computed total", async () => {
    mocks.orderFindOne.mockResolvedValue(null);
    await expect(
      finalizePaidOrder({
        reference: "ref-2",
        paidAmountKobo: 100, // way too low vs the real ₦13,000 total
        shippingAddress: { name: "A", email: "a@test.com", phone: "", address: "", city: "", state: "" },
        items: [{ product: "p1", quantity: 2 }],
        shippingCost: 3000,
        contextUserId: "u1",
      }),
    ).rejects.toThrow(/does not match/);
    expect(mocks.orderCreate).not.toHaveBeenCalled();
  });
});

describe("finalizePaidOrder — idempotency / duplicate reference", () => {
  it("returns the existing order and does not create a second one for a repeated reference", async () => {
    const existing = { _id: "o-existing", paymentReference: "ref-dup" };
    mocks.orderFindOne.mockResolvedValue(existing);

    const { order, created } = await finalizePaidOrder({
      reference: "ref-dup",
      paidAmountKobo: 1300000,
      shippingAddress: { name: "A", email: "a@test.com", phone: "", address: "", city: "", state: "" },
      items: [{ product: "p1", quantity: 2 }],
      shippingCost: 3000,
      contextUserId: "u1",
    });

    expect(created).toBe(false);
    expect(order).toBe(existing);
    expect(mocks.orderCreate).not.toHaveBeenCalled();
  });

  it("handles a race where two callers finalize the same reference at once (duplicate-key error)", async () => {
    // First lookup finds nothing (both callers passed the early check)...
    mocks.orderFindOne.mockResolvedValueOnce(null);
    // ...but create() hits the unique index because the other caller won the race.
    const dupError = Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
    mocks.orderCreate.mockRejectedValueOnce(dupError);
    // The second findOne (inside the catch block) finds the winner's order.
    const winner = { _id: "o-winner", paymentReference: "ref-race" };
    mocks.orderFindOne.mockResolvedValueOnce(winner);

    const { order, created } = await finalizePaidOrder({
      reference: "ref-race",
      paidAmountKobo: 1300000,
      shippingAddress: { name: "A", email: "a@test.com", phone: "", address: "", city: "", state: "" },
      items: [{ product: "p1", quantity: 2 }],
      shippingCost: 3000,
      contextUserId: "u1",
    });

    expect(created).toBe(false);
    expect(order).toBe(winner);
  });
});

describe("reduceStockAfterPayment", () => {
  beforeEach(() => {
    mocks.productUpdateOne.mockResolvedValue({});
    mocks.productUpdateMany.mockResolvedValue({});
  });

  it("decrements a sized item's size-level and total stock together", async () => {
    await reduceStockAfterPayment([{ product: "p1", quantity: 2, size: "M" }]);
    expect(mocks.productUpdateOne).toHaveBeenCalledWith(
      { _id: "p1" },
      { $inc: { "sizeStock.$[s].stock": -2, stock: -2 } },
      { arrayFilters: [{ "s.size": "M" }] },
    );
  });

  it("decrements only total stock for an unsized item", async () => {
    await reduceStockAfterPayment([{ product: "p1", quantity: 3 }]);
    expect(mocks.productUpdateOne).toHaveBeenCalledWith(
      { _id: "p1" },
      { $inc: { stock: -3 } },
    );
  });

  it("always runs the floor-at-zero safety net after decrementing", async () => {
    await reduceStockAfterPayment([{ product: "p1", quantity: 1 }]);
    // Clamps the product-level total...
    expect(mocks.productUpdateMany).toHaveBeenCalledWith(
      { stock: { $lt: 0 } },
      { $set: { stock: 0 } },
    );
    // ...and any size-level stock that went negative.
    expect(mocks.productUpdateMany).toHaveBeenCalledWith(
      { "sizeStock.stock": { $lt: 0 } },
      { $set: { "sizeStock.$[s].stock": 0 } },
      { arrayFilters: [{ "s.stock": { $lt: 0 } }] },
    );
  });
});
