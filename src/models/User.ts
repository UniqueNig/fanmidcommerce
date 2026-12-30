import mongoose, { Document, Types } from "mongoose";

export interface IAddress {
  _id: Types.ObjectId;
  label: string;
  name: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  isDefault: boolean;
}

export interface IUser extends Document {
  name: string;
  email: string;
  phone?: string;
  address?: string;
  password: string;
  role: "user" | "admin" | "superadmin";
  status: "Active" | "Inactive";
  addresses: Types.DocumentArray<IAddress>;
  createdAt?: Date;
  updatedAt?: Date;
}

const userSchema = new mongoose.Schema<IUser>(
  {
    name: {
      type: String,
      required: true,
    },

    email: {
      type: String,
      required: true,
      unique: true,
    },

    phone: {
      type: String,
    },

    address: {
      type: String,
    },

    password: {
      type: String,
      required: true,
    },

    role: {
      type: String,
      enum: ["user", "admin", "superadmin"],
      default: "user",
    },

    // ✅ ADD THIS — tracks whether admin has disabled the account
    status: {
      type: String,
      enum: ["Active", "Inactive"],
      default: "Active",
    },

    // Saved delivery addresses (managed from the dashboard, used at checkout)
    addresses: [
      {
        label: { type: String, default: "" }, // "Home", "Work"
        name: { type: String, required: true },
        phone: { type: String, default: "" },
        address: { type: String, required: true },
        city: { type: String, default: "" },
        state: { type: String, default: "" },
        isDefault: { type: Boolean, default: false },
      },
    ],
  },
  { timestamps: true }, // gives us createdAt (used as "joined")
);

const userModel: mongoose.Model<IUser> =
  (mongoose.models["fanmidcommerce-users"] as mongoose.Model<IUser>) ||
  mongoose.model<IUser>("fanmidcommerce-users", userSchema);

// delete mongoose.models["fanmidcommerce-users"];
// const userModel = mongoose.model("fanmidcommerce-users", userSchema);

export default userModel;
