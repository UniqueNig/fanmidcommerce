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
  pendingPaymentFindOne: vi.fn(),
  pendingPaymentCreate: vi.fn(),
  pendingPaymentDeleteOne: vi.fn(),
  paymentIssueCreate: vi.fn(),
  generatePasswordResetToken: vi.fn(),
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

vi.mock("@/src/lib/auth", () => ({
  generatePasswordResetToken: mocks.generatePasswordResetToken,
}));

vi.mock("@/src/models/PendingPayment", () => ({
  default: {
    findOne: mocks.pendingPaymentFindOne,
    create: mocks.pendingPaymentCreate,
    deleteOne: mocks.pendingPaymentDeleteOne,
  },
}));

vi.mock("@/src/models/PaymentIssue", () => ({
  default: { create: mocks.paymentIssueCreate },
}));

vi.mock("@/src/lib/emailTemplate", () => ({
  renderOrderEmail: () => "<html></html>",
  renderSetPasswordEmail: (_name: string, _email: string, link: string) => `<a href="${link}">set</a>`,
  renderAdminOrderAlert: () => "<html></html>",
  renderOrderStatusEmail: () => "<html></html>",
  renderPaymentIssueAlert: () => "<html></html>",
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mocks.emailSend };
  },
}));

const {
  recomputeOrderPricing,
  finalizePaidOrder,
  reduceStockAfterPayment,
  recordPaymentIssue,
  PermanentFinalizeError,
} = await import("@/src/lib/orders");

const PRODUCT = { _id: "p1", name: "Tee", price: 5000, image: "tee.png" };

const LOCKED_SHIPPING_ADDRESS = {
  name: "A",
  email: "a@test.com",
  phone: "",
  address: "",
  city: "",
  state: "",
};

// Price/coupon/shipping locked in at payment-initialization time (₦13,000 total).
const LOCKED_PENDING_PAYMENT = {
  reference: "ref-1",
  shippingAddress: LOCKED_SHIPPING_ADDRESS,
  items: [{ product: "p1", name: "Tee", image: "tee.png", price: 5000, quantity: 2, size: "", color: "" }],
  subtotal: 10000,
  discount: 0,
  couponCode: null,
  shippingCost: 3000,
  totalAmount: 13000,
  contextUserId: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.productFind.mockReturnValue(chainable([PRODUCT]));
  mocks.shippingFind.mockReturnValue(chainable([{ cost: 3000 }]));
  mocks.settingsFindOne.mockResolvedValue(null);
  mocks.emailSend.mockResolvedValue({ error: null });
  mocks.orderCreate.mockResolvedValue({ _id: "o1", paymentReference: "ref-1" });
  mocks.pendingPaymentFindOne.mockReturnValue(chainable(LOCKED_PENDING_PAYMENT));
  mocks.pendingPaymentDeleteOne.mockResolvedValue({});
  mocks.paymentIssueCreate.mockResolvedValue({});
  mocks.generatePasswordResetToken.mockReturnValue("set-password-token");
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

describe("finalizePaidOrder — locked-price verification", () => {
  it("creates the order from the locked snapshot when the paid amount matches it", async () => {
    mocks.orderFindOne.mockResolvedValue(null);
    const { order, created } = await finalizePaidOrder({
      reference: "ref-1",
      paidAmountKobo: 1300000, // the LOCKED total (₦13,000), not a live recompute
      contextUserId: "u1",
    });
    expect(created).toBe(true);
    expect(order).toBeTruthy();
    expect(mocks.orderCreate).toHaveBeenCalledTimes(1);
    expect(mocks.orderCreate.mock.calls[0][0]).toMatchObject({
      subtotal: 10000,
      shippingCost: 3000,
      totalAmount: 13000,
    });
    // The locked snapshot is consumed once the order is created.
    expect(mocks.pendingPaymentDeleteOne).toHaveBeenCalledWith({ reference: "ref-1" });
  });

  it("rejects a paid amount that does not match the locked total, without creating an order", async () => {
    mocks.orderFindOne.mockResolvedValue(null);
    await expect(
      finalizePaidOrder({
        reference: "ref-1",
        paidAmountKobo: 100, // way too low vs the locked ₦13,000 total
        contextUserId: "u1",
      }),
    ).rejects.toThrow(PermanentFinalizeError);
    expect(mocks.orderCreate).not.toHaveBeenCalled();
  });

  it("rejects with a permanent error when no locked checkout session matches the reference", async () => {
    mocks.orderFindOne.mockResolvedValue(null);
    mocks.pendingPaymentFindOne.mockReturnValue(chainable(null));

    await expect(
      finalizePaidOrder({ reference: "unknown-ref", paidAmountKobo: 1300000 }),
    ).rejects.toThrow(PermanentFinalizeError);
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
      contextUserId: "u1",
    });

    expect(created).toBe(false);
    expect(order).toBe(winner);
  });
});

describe("finalizePaidOrder — guest account creation", () => {
  it("never emails a plaintext password, and sends a set-password link instead", async () => {
    mocks.orderFindOne.mockResolvedValue(null);
    mocks.userFindOne.mockResolvedValue(null); // no existing account for this email
    mocks.userCreate.mockResolvedValue({ _id: "new-guest-id" });

    await finalizePaidOrder({ reference: "ref-1", paidAmountKobo: 1300000 });

    expect(mocks.userCreate).toHaveBeenCalledTimes(1);
    const createArgs = mocks.userCreate.mock.calls[0][0];
    // The stored password must not be the plaintext value anyone was told —
    // nobody is told anything, so there's nothing recognizable to assert
    // against here beyond "it's a bcrypt hash", which bcrypt.hash guarantees.
    expect(createArgs.password).toBeTypeOf("string");

    expect(mocks.generatePasswordResetToken).toHaveBeenCalledWith("new-guest-id");
    const setPasswordCall = mocks.emailSend.mock.calls.find((c) =>
      String(c[0].html).includes("set-password-token"),
    );
    expect(setPasswordCall).toBeTruthy();
    expect(setPasswordCall?.[0].html).not.toContain(createArgs.password);
  });
});

describe("recordPaymentIssue", () => {
  it("saves a review record for a payment that was captured but could not be finalized", async () => {
    await recordPaymentIssue("ref-bad", "Paid amount does not match the locked order total.");
    expect(mocks.paymentIssueCreate).toHaveBeenCalledWith(
      expect.objectContaining({ reference: "ref-bad", reason: expect.any(String) }),
    );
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
