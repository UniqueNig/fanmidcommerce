import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { connectDB } from "@/src/lib/db";
import { recomputeOrderPricing } from "@/src/lib/orders";
import { getVerifiedUserId } from "@/src/lib/auth";
import pendingPaymentModel from "@/src/models/PendingPayment";
import { rateLimitAsync, clientIp } from "@/src/lib/rateLimit";
import { siteConfig } from "@/src/config/site";

type ItemInput = { product: string; quantity: number; size?: string; color?: string };

const isNonEmptyString = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

/**
 * Validates the cart, computes the real total server-side (never trusts a
 * client-sent amount), locks that snapshot in against a server-generated
 * reference, and forwards only an allow-listed set of fields to Paystack.
 */
export async function POST(req: NextRequest) {
  const allowed = await rateLimitAsync(`paystack-init:${clientIp(req)}`, 5, 60_000);
  if (!allowed) {
    return NextResponse.json(
      { status: false, message: "Too many attempts. Please wait a minute and try again." },
      { status: 429 },
    );
  }

  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) {
    return NextResponse.json({ status: false, message: "Payment is not configured" }, { status: 500 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ status: false, message: "Invalid request body" }, { status: 400 });
  }

  const { email, name, phone, address, city, state, items, shippingCost, couponCode } =
    (body ?? {}) as Record<string, unknown>;

  if (
    !isNonEmptyString(email) ||
    !isNonEmptyString(name) ||
    !isNonEmptyString(phone) ||
    !isNonEmptyString(address) ||
    !isNonEmptyString(city) ||
    !isNonEmptyString(state)
  ) {
    return NextResponse.json({ status: false, message: "Missing or invalid customer details" }, { status: 400 });
  }

  if (!Array.isArray(items) || items.length === 0) {
    return NextResponse.json({ status: false, message: "Your cart is empty" }, { status: 400 });
  }
  for (const item of items as ItemInput[]) {
    if (!isNonEmptyString(item?.product) || typeof item?.quantity !== "number" || item.quantity <= 0) {
      return NextResponse.json({ status: false, message: "Invalid cart item" }, { status: 400 });
    }
  }

  await connectDB();

  let pricing;
  try {
    pricing = await recomputeOrderPricing(
      (items as ItemInput[]).map((i) => ({
        product: i.product,
        quantity: i.quantity,
        size: i.size,
        color: i.color,
      })),
      typeof shippingCost === "number" ? shippingCost : 0,
      typeof couponCode === "string" ? couponCode : null,
    );
  } catch (err) {
    return NextResponse.json(
      { status: false, message: err instanceof Error ? err.message : "Could not price this order" },
      { status: 400 },
    );
  }

  const reference = `${siteConfig.paymentRefPrefix}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const shippingAddress = { name, email, phone, address, city, state };
  const contextUserId = await getVerifiedUserId(req);

  await pendingPaymentModel.create({
    reference,
    shippingAddress,
    items: pricing.lines,
    subtotal: pricing.subtotal,
    discount: pricing.discount,
    couponCode: pricing.couponCode,
    shippingCost: pricing.shippingCost,
    totalAmount: pricing.totalAmount,
    contextUserId,
  });

  const origin = req.headers.get("origin") || process.env.NEXT_PUBLIC_SITE_URL || "";
  const callback_url = `${origin}/order-success?ref=${reference}`;

  const res = await fetch("https://api.paystack.co/transaction/initialize", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
    // Allow-listed fields only — never the raw client body.
    body: JSON.stringify({
      email,
      amount: Math.round(pricing.totalAmount * 100),
      currency: "NGN",
      reference,
      callback_url,
    }),
  });

  const data = await res.json();
  return NextResponse.json(data, { status: res.status });
}
