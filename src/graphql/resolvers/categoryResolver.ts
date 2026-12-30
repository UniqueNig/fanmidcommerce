import type { HydratedDocument } from "mongoose";
import type { GraphqlContext } from "@/src/graphql/context";
import { connectDB } from "@/src/lib/db";
import categoryModel, { type ICategory } from "@/src/models/Category";

// 🔒 Throws unless the caller is an admin/superadmin.
function requireAdmin(context: GraphqlContext) {
  if (!context?.user || !["admin", "superadmin"].includes(context.user.role)) {
    throw new Error("Unauthorized");
  }
}

export const categoryResolvers = {
  Category: {
    id: (parent: HydratedDocument<ICategory>) => parent._id?.toString(),
    name: (parent: HydratedDocument<ICategory>) => parent.name ?? null,
    slug: (parent: HydratedDocument<ICategory>) => parent.slug ?? null,
    productCount: async (parent: HydratedDocument<ICategory>) => {
      const { default: productModel } = await import("@/src/models/Product");
      return await productModel.countDocuments({ category: parent._id });
    },
  },
  Query: {
    // NOTE: `products` and `createProduct` intentionally live ONLY in
    // productResolver now. They used to be duplicated here, and because
    // mergeResolvers lets the later file win, this barebones copy (no auth,
    // no slug) was silently overriding the real one.
    categories: async () => {
      await connectDB();
      return await categoryModel.find();
    },
  },

  Mutation: {
    createCategory: async (
      _: unknown,
      {
        name,
        slug,
        description,
      }: { name: string; slug: string; description?: string },
      context: GraphqlContext,
    ) => {
      await connectDB();
      requireAdmin(context);
      const existing = await categoryModel.findOne({ slug });
      if (existing) return existing;

      const category = await categoryModel.create({
        name,
        slug,
        description: description ?? "",
      });
      return category;
    },

    updateCategory: async (
      _: unknown,
      { id, name, description }: { id: string; name: string; description?: string },
      context: GraphqlContext,
    ) => {
      await connectDB();
      requireAdmin(context);
      const slug = name.toLowerCase().replace(/\s+/g, "-");
      return await categoryModel.findByIdAndUpdate(
        id,
        { name, slug, description },
        { new: true },
      );
    },

    deleteCategory: async (_: unknown, { id }: { id: string }, context: GraphqlContext) => {
      await connectDB();
      requireAdmin(context);
      return await categoryModel.findByIdAndDelete(id);
    },
  },
};
