import mongoose, { Document } from "mongoose";

export interface IShippingMethod extends Document {
  label: string;
  description: string;
  cost: number;
  active: boolean;
  sortOrder: number;
  createdAt?: Date;
  updatedAt?: Date;
}

const shippingMethodSchema = new mongoose.Schema<IShippingMethod>(
  {
    label: { type: String, required: true }, // "Standard Delivery"
    description: { type: String, default: "" }, // "5–7 business days"
    cost: { type: Number, required: true }, // ₦ amount
    active: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true },
);

const shippingMethodModel: mongoose.Model<IShippingMethod> =
  (mongoose.models["fanmidcommerce-shipping-methods"] as mongoose.Model<IShippingMethod>) ||
  mongoose.model<IShippingMethod>("fanmidcommerce-shipping-methods", shippingMethodSchema);

export default shippingMethodModel;
