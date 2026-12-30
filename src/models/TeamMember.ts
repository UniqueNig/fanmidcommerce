import mongoose, { Document } from "mongoose";

export interface ITeamMember extends Document {
  name: string;
  role: string;
  image: string;
  sortOrder: number;
  createdAt?: Date;
  updatedAt?: Date;
}

const teamMemberSchema = new mongoose.Schema<ITeamMember>(
  {
    name: { type: String, required: true },
    role: { type: String, default: "" },
    image: { type: String, default: "" },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true },
);

const teamMemberModel: mongoose.Model<ITeamMember> =
  (mongoose.models["fanmidcommerce-team"] as mongoose.Model<ITeamMember>) ||
  mongoose.model<ITeamMember>("fanmidcommerce-team", teamMemberSchema);

export default teamMemberModel;
