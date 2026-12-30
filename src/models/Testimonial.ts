import mongoose, { Document } from "mongoose";

export interface ITestimonial extends Document {
  name: string;
  location: string;
  text: string;
  rating: number;
  active: boolean;
  sortOrder: number;
  createdAt?: Date;
  updatedAt?: Date;
}

const testimonialSchema = new mongoose.Schema<ITestimonial>(
  {
    name: { type: String, required: true },
    location: { type: String, default: "" },
    text: { type: String, required: true },
    rating: { type: Number, default: 5, min: 1, max: 5 },
    active: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true },
);

const testimonialModel: mongoose.Model<ITestimonial> =
  (mongoose.models["fanmidcommerce-testimonials"] as mongoose.Model<ITestimonial>) ||
  mongoose.model<ITestimonial>("fanmidcommerce-testimonials", testimonialSchema);

export default testimonialModel;
