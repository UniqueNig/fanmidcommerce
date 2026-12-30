import mongoose, { Document, Types } from "mongoose";
import type { IOrderItem, IShippingAddress } from "@/src/models/Order";

export interface IPendingPayment extends Document {
  reference: string;
  shippingAddress: IShippingAddress;
  items: Types.DocumentArray<IOrderItem>;
  subtotal: number;
  discount: number;
  couponCode?: string | null;
  shippingCost: number;
  totalAmount: number;
  contextUserId?: string | null;
}

// A price/coupon/shipping snapshot locked in when a Paystack transaction is
// initialized — so a later product-price or coupon change can't break (or
// silently alter) a payment that's already in flight. Looked up by reference
// at finalize time instead of recomputing against possibly-changed data.
const pendingPaymentSchema = new mongoose.Schema<IPendingPayment>(
  {
    reference: { type: String, required: true, unique: true },

    shippingAddress: {
      name: { type: String, required: true },
      address: { type: String, required: true },
      city: { type: String, required: true },
      state: { type: String, required: true },
      phone: { type: String, required: true },
      email: { type: String, required: true },
    },

    items: [
      {
        product: { type: mongoose.Schema.Types.ObjectId, required: true },
        name: { type: String, required: true },
        image: { type: String },
        price: { type: Number, required: true },
        quantity: { type: Number, required: true },
        size: { type: String, default: "" },
        color: { type: String, default: "" },
      },
    ],

    subtotal: { type: Number, required: true },
    discount: { type: Number, default: 0 },
    couponCode: { type: String, default: null },
    shippingCost: { type: Number, default: 0 },
    totalAmount: { type: Number, required: true },

    contextUserId: { type: String, default: null },
  },
  { timestamps: true },
);

const pendingPaymentModel: mongoose.Model<IPendingPayment> =
  (mongoose.models["fanmidcommerce-pending-payments"] as mongoose.Model<IPendingPayment>) ||
  mongoose.model<IPendingPayment>("fanmidcommerce-pending-payments", pendingPaymentSchema);

export default pendingPaymentModel;
