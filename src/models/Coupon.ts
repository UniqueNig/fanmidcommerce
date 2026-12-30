import mongoose, { Document } from "mongoose";

export interface ICoupon extends Document {
  code: string;
  type: "percent" | "fixed";
  value: number;
  minSubtotal: number;
  active: boolean;
  expiresAt: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

const couponSchema = new mongoose.Schema<ICoupon>(
  {
    // The code customers type, stored uppercased for case-insensitive matching.
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },

    // "percent" → value is a % off (e.g. 10 = 10%)
    // "fixed"   → value is a flat ₦ amount off
    type: { type: String, enum: ["percent", "fixed"], required: true },
    value: { type: Number, required: true },

    // Minimum cart subtotal required to use the coupon (0 = no minimum).
    minSubtotal: { type: Number, default: 0 },

    // Whether the coupon can currently be used.
    active: { type: Boolean, default: true },

    // Optional expiry date (null = never expires).
    expiresAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (
        _doc: unknown,
        ret: Record<string, unknown> & { _id?: { toString(): string }; id?: string; __v?: number },
      ) => {
        ret.id = ret._id?.toString();
        delete ret._id;
        delete ret.__v;
      },
    },
  },
);

const couponModel: mongoose.Model<ICoupon> =
  (mongoose.models["fanmidcommerce-coupons"] as mongoose.Model<ICoupon>) ||
  mongoose.model<ICoupon>("fanmidcommerce-coupons", couponSchema);

export default couponModel;
