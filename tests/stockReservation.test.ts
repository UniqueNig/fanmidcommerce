import { describe, it, expect, vi, beforeEach } from "vitest";

// Covers the UNPAID "place order" path's stock reservation (reserveStockStrict
// in orderResolver.ts) — the guarantee that it never oversells and rolls back
// any already-reserved items if a later one is out of stock.

const mocks = vi.hoisted(() => ({
  productFindOneAndUpdate: vi.fn(),
  productUpdateOne: vi.fn(),
  orderCreate: vi.fn(),
  recomputeOrderPricing: vi.fn(),
}));

vi.mock("@/src/lib/db", () => ({ connectDB: vi.fn() }));

vi.mock("@/src/models/Product", () => ({
  default: {
    findOneAndUpdate: mocks.productFindOneAndUpdate,
    updateOne: mocks.productUpdateOne,
  },
}));

vi.mock("@/src/models/Order", () => ({
  default: { create: mocks.orderCreate },
}));

vi.mock("@/src/lib/orders", () => ({
  recomputeOrderPricing: mocks.recomputeOrderPricing,
  finalizePaidOrder: vi.fn(),
  formatOrder: (o: unknown) => o,
  sendOrderStatusEmail: vi.fn(),
}));

const { orderResolvers } = await import("@/src/graphql/resolvers/orderResolver");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.orderCreate.mockResolvedValue({ _id: "o1" });
});

describe("createOrder stock reservation", () => {
  it("reserves stock for every line when all are in stock", async () => {
    mocks.recomputeOrderPricing.mockResolvedValue({
      lines: [
        { product: "p1", name: "Tee", quantity: 2 },
        { product: "p2", name: "Cap", quantity: 1 },
      ],
      subtotal: 1000,
      discount: 0,
      couponCode: null,
      shippingCost: 0,
      totalAmount: 1000,
    });
    // Both findOneAndUpdate calls "succeed" (enough stock).
    mocks.productFindOneAndUpdate.mockResolvedValue({ _id: "p1" });

    await orderResolvers.Mutation.createOrder(
      null,
      { items: [], shippingAddress: {}, shippingCost: 0 },
      { user: null },
    );

    expect(mocks.productFindOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(mocks.productFindOneAndUpdate).toHaveBeenCalledWith(
      { _id: "p1", stock: { $gte: 2 } },
      { $inc: { stock: -2 } },
    );
    expect(mocks.productUpdateOne).not.toHaveBeenCalled(); // no rollback needed
  });

  it("rolls back already-reserved stock and throws when a later item is short", async () => {
    mocks.recomputeOrderPricing.mockResolvedValue({
      lines: [
        { product: "p1", name: "Tee", quantity: 2 },
        { product: "p2", name: "Cap", quantity: 50 }, // not enough stock
      ],
      subtotal: 1000,
      discount: 0,
      couponCode: null,
      shippingCost: 0,
      totalAmount: 1000,
    });
    // p1 reserves fine; p2's conditional update matches nothing (findOneAndUpdate -> null).
    mocks.productFindOneAndUpdate
      .mockResolvedValueOnce({ _id: "p1" })
      .mockResolvedValueOnce(null);

    await expect(
      orderResolvers.Mutation.createOrder(
        null,
        { items: [], shippingAddress: {}, shippingCost: 0 },
        { user: null },
      ),
    ).rejects.toThrow(/Not enough stock for "Cap"/);

    // p1's reservation must be rolled back (stock added back).
    expect(mocks.productUpdateOne).toHaveBeenCalledWith(
      { _id: "p1" },
      { $inc: { stock: 2 } },
    );
    // The order itself must never be created when reservation fails.
    expect(mocks.orderCreate).not.toHaveBeenCalled();
  });
});
