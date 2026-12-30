import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  orderFindById: vi.fn(),
  productUpdateOne: vi.fn(),
  sendOrderStatusEmail: vi.fn(),
}));

vi.mock("@/src/lib/db", () => ({ connectDB: vi.fn() }));
vi.mock("@/src/models/Order", () => ({
  default: { findById: mocks.orderFindById },
  OrderStatus: {},
}));
vi.mock("@/src/models/Product", () => ({ default: { updateOne: mocks.productUpdateOne } }));
vi.mock("@/src/lib/orders", () => ({
  finalizePaidOrder: vi.fn(),
  formatOrder: (o: unknown) => o,
  sendOrderStatusEmail: mocks.sendOrderStatusEmail,
}));

const { orderResolvers } = await import("@/src/graphql/resolvers/orderResolver");

const ADMIN_CTX = { user: { id: "admin1", role: "admin" }, ip: "1.2.3.4" };

function makeOrder(overrides: Record<string, unknown> = {}) {
  return {
    status: "Processing",
    items: [{ product: "p1", quantity: 2, size: "M" }],
    save: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.productUpdateOne.mockResolvedValue({});
  mocks.sendOrderStatusEmail.mockResolvedValue(undefined);
});

describe("updateOrderStatus — stock release on cancel/fail", () => {
  it("restores both the product total AND the size-level stock for a sized item", async () => {
    mocks.orderFindById.mockResolvedValue(makeOrder());

    await orderResolvers.Mutation.updateOrderStatus(
      null,
      { id: "o1", status: "Cancelled" },
      ADMIN_CTX,
    );

    expect(mocks.productUpdateOne).toHaveBeenCalledWith(
      { _id: "p1" },
      { $inc: { "sizeStock.$[s].stock": 2, stock: 2 } },
      { arrayFilters: [{ "s.size": "M" }] },
    );
  });

  it("restores only the product total for an unsized item", async () => {
    mocks.orderFindById.mockResolvedValue(
      makeOrder({ items: [{ product: "p1", quantity: 3, size: "" }] }),
    );

    await orderResolvers.Mutation.updateOrderStatus(
      null,
      { id: "o1", status: "Failed" },
      ADMIN_CTX,
    );

    expect(mocks.productUpdateOne).toHaveBeenCalledWith(
      { _id: "p1" },
      { $inc: { stock: 3 } },
    );
  });

  it("does not release stock again on a repeated Cancelled transition", async () => {
    mocks.orderFindById.mockResolvedValue(makeOrder({ status: "Cancelled" }));

    await orderResolvers.Mutation.updateOrderStatus(
      null,
      { id: "o1", status: "Cancelled" },
      ADMIN_CTX,
    );

    expect(mocks.productUpdateOne).not.toHaveBeenCalled();
  });
});
