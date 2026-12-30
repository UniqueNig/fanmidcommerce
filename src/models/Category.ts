import mongoose, { Document } from "mongoose";

export interface ICategory extends Document {
  name: string;
  slug: string;
  description: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const categorySchema = new mongoose.Schema<ICategory>(
  {
    name: { type: String, required: true, unique: true }, // "Tops"
    slug: { type: String, required: true, unique: true }, // "tops"
    description: { type: String, default: "" }, // shown on category pages
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (
        _doc: unknown,
        ret: Record<string, unknown> & { _id?: { toString(): string }; id?: string; __v?: number },
      ) => {
        ret.id = ret._id?.toString();
        delete ret._id;
        delete ret.__v;
      },
    },
  }
);

// export default mongoose.models.Category ||
//   mongoose.model("Category", categorySchema);

  const categoryModel: mongoose.Model<ICategory> =
    (mongoose.models["fanmidcommerce-categories"] as mongoose.Model<ICategory>) ||
    mongoose.model<ICategory>("fanmidcommerce-categories", categorySchema);

  export default categoryModel;