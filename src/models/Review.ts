import mongoose, { Document, Types } from "mongoose";

export interface IReview extends Document {
  product: Types.ObjectId;
  productName: string;
  user: Types.ObjectId;
  name: string;
  rating: number;
  comment: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const reviewSchema = new mongoose.Schema<IReview>(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "fanmidcommerce-products",
      required: true,
    },
    productName: { type: String, default: "" }, // snapshot for admin display
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "fanmidcommerce-users",
      required: true,
    },
    name: { type: String, required: true }, // reviewer name snapshot
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, default: "" },
  },
  { timestamps: true },
);

// One review per user per product (re-submitting updates the existing one).
reviewSchema.index({ product: 1, user: 1 }, { unique: true });

const reviewModel: mongoose.Model<IReview> =
  (mongoose.models["fanmidcommerce-reviews"] as mongoose.Model<IReview>) ||
  mongoose.model<IReview>("fanmidcommerce-reviews", reviewSchema);

export default reviewModel;
