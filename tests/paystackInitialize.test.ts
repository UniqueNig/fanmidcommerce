import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  recomputeOrderPricing: vi.fn(),
  pendingPaymentCreate: vi.fn(),
  rateLimitAsync: vi.fn(),
  getVerifiedUserId: vi.fn(),
}));

vi.mock("@/src/lib/db", () => ({ connectDB: vi.fn() }));
vi.mock("@/src/lib/orders", () => ({ recomputeOrderPricing: mocks.recomputeOrderPricing }));
vi.mock("@/src/models/PendingPayment", () => ({ default: { create: mocks.pendingPaymentCreate } }));
vi.mock("@/src/lib/rateLimit", () => ({
  rateLimitAsync: mocks.rateLimitAsync,
  clientIp: () => "1.2.3.4",
}));
vi.mock("@/src/lib/auth", () => ({ getVerifiedUserId: mocks.getVerifiedUserId }));

const { POST } = await import("@/app/api/paystack/initialize/route");

const VALID_BODY = {
  email: "buyer@test.com",
  name: "Buyer",
  phone: "0800",
  address: "1 Road",
  city: "Lagos",
  state: "Lagos",
  shippingCost: 3000,
  couponCode: null,
  items: [{ product: "p1", quantity: 2, size: "M", color: "" }],
};

const LOCKED_PRICING = {
  lines: [{ product: "p1", name: "Tee", image: null, price: 5000, quantity: 2, size: "M", color: "" }],
  subtotal: 10000,
  discount: 0,
  couponCode: null,
  shippingCost: 3000,
  totalAmount: 13000,
};

function makeRequest(body: unknown) {
  return new NextRequest("http://localhost/api/paystack/initialize", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.PAYSTACK_SECRET_KEY = "sk_test_123";
  mocks.rateLimitAsync.mockResolvedValue(true);
  mocks.recomputeOrderPricing.mockResolvedValue(LOCKED_PRICING);
  mocks.pendingPaymentCreate.mockResolvedValue({});
  mocks.getVerifiedUserId.mockResolvedValue(null);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      status: 200,
      json: async () => ({
        status: true,
        data: { authorization_url: "https://paystack.test/pay", reference: "locked-ref" },
      }),
    }),
  );
});

describe("POST /api/paystack/initialize", () => {
  it("rejects a request missing required customer details", async () => {
    const res = await POST(makeRequest({ ...VALID_BODY, email: "" }));
    expect(res.status).toBe(400);
    expect(mocks.recomputeOrderPricing).not.toHaveBeenCalled();
  });

  it("rejects an empty cart", async () => {
    const res = await POST(makeRequest({ ...VALID_BODY, items: [] }));
    expect(res.status).toBe(400);
    expect(mocks.recomputeOrderPricing).not.toHaveBeenCalled();
  });

  it("rejects a malformed cart item", async () => {
    const res = await POST(makeRequest({ ...VALID_BODY, items: [{ product: "p1", quantity: -1 }] }));
    expect(res.status).toBe(400);
  });

  it("is rate limited per client IP", async () => {
    mocks.rateLimitAsync.mockResolvedValue(false);
    const res = await POST(makeRequest(VALID_BODY));
    expect(res.status).toBe(429);
    expect(mocks.recomputeOrderPricing).not.toHaveBeenCalled();
  });

  it("computes the amount server-side and sends only allowed fields to Paystack", async () => {
    const res = await POST(makeRequest(VALID_BODY));
    expect(res.status).toBe(200);

    expect(mocks.recomputeOrderPricing).toHaveBeenCalledWith(
      [{ product: "p1", quantity: 2, size: "M", color: "" }],
      3000,
      null,
    );

    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.paystack.co/transaction/initialize");
    const sentBody = JSON.parse(options.body);
    // Server-computed amount, not anything the client could have sent.
    expect(sentBody.amount).toBe(1300000);
    expect(Object.keys(sentBody).sort()).toEqual(
      ["amount", "callback_url", "currency", "email", "reference"].sort(),
    );
  });

  it("locks in the computed price/coupon/shipping snapshot against the generated reference", async () => {
    await POST(makeRequest(VALID_BODY));
    expect(mocks.pendingPaymentCreate).toHaveBeenCalledTimes(1);
    const saved = mocks.pendingPaymentCreate.mock.calls[0][0];
    expect(saved.totalAmount).toBe(13000);
    expect(saved.items).toEqual(LOCKED_PRICING.lines);
    expect(saved.reference).toEqual(expect.stringContaining("FANMID-"));
  });

  it("returns 400 when recomputing the price fails (e.g. a product no longer exists)", async () => {
    mocks.recomputeOrderPricing.mockRejectedValue(new Error("One or more items are no longer available."));
    const res = await POST(makeRequest(VALID_BODY));
    expect(res.status).toBe(400);
    expect(mocks.pendingPaymentCreate).not.toHaveBeenCalled();
  });

  it("saves the verified logged-in user's id on the locked snapshot", async () => {
    mocks.getVerifiedUserId.mockResolvedValue("user-42");
    await POST(makeRequest(VALID_BODY));
    const saved = mocks.pendingPaymentCreate.mock.calls[0][0];
    expect(saved.contextUserId).toBe("user-42");
  });

  it("leaves contextUserId null when no valid session is present", async () => {
    mocks.getVerifiedUserId.mockResolvedValue(null);
    await POST(makeRequest(VALID_BODY));
    const saved = mocks.pendingPaymentCreate.mock.calls[0][0];
    expect(saved.contextUserId).toBeNull();
  });
});
