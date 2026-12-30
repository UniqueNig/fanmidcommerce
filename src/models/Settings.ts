import mongoose, { Document } from "mongoose";
import { siteConfig } from "@/src/config/site";

export interface ISettings extends Document {
  storeName: string;
  currency: string;
  contactEmail: string;
  whatsapp: string;
  paystackPublicKey: string;
  paystackSecretKey: string;
  emailNotifs: boolean;
  orderNotifs: boolean;
}

const settingsSchema = new mongoose.Schema<ISettings>(
  {
    storeName:     { type: String, default: siteConfig.name },
    currency:      { type: String, default: "NGN" },
    contactEmail:  { type: String, default: "" },
    whatsapp:      { type: String, default: "" },
    paystackPublicKey:  { type: String, default: "" },
    paystackSecretKey:  { type: String, default: "" },
    emailNotifs:   { type: Boolean, default: true },
    orderNotifs:   { type: Boolean, default: true },
  },
  { timestamps: true },
);

const settingsModel: mongoose.Model<ISettings> =
  (mongoose.models["fanmidcommerce-settings"] as mongoose.Model<ISettings>) ||
  mongoose.model<ISettings>("fanmidcommerce-settings", settingsSchema);

export default settingsModel;
