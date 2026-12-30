import mongoose, { Document } from "mongoose";

export interface ISubscriber extends Document {
  email: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const subscriberSchema = new mongoose.Schema<ISubscriber>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  },
  { timestamps: true },
);

const subscriberModel: mongoose.Model<ISubscriber> =
  (mongoose.models["fanmidcommerce-subscribers"] as mongoose.Model<ISubscriber>) ||
  mongoose.model<ISubscriber>("fanmidcommerce-subscribers", subscriberSchema);

export default subscriberModel;
