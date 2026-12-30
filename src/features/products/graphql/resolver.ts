import mongoose, { Types } from "mongoose";
import type { HydratedDocument } from "mongoose";
import type { GraphqlContext } from "@/src/graphql/context";
import { connectDB } from "@/src/lib/db";
import categoryModel from "@/src/models/Category";
import productModel, { type IProduct } from "@/src/models/Product";
import { makeUniqueSlug, slugify } from "@/src/lib/slug";
import { diffRestock, fulfillStockAlerts } from "@/src/lib/stockAlerts";

// Escape any regex-special characters so a product name can be used safely
// inside a `new RegExp(...)` (e.g. a name with "(" won't break the query).
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type ProductMutationInput = Partial<{
  name: string;
  slug: string;
  description: string;
  price: number;
  image: string;
  images: string[];
  stock: number;
  sizes: string[];
  sizeStock: { size?: string; stock?: number }[];
  colors: { name?: string; hex?: string; images?: string[] }[];
  sizeGuide: "clothing" | "footwear" | "none";
  materials: string;
  sizingFit: string;
  careInstructions: string;
  category: string;
  isNew: boolean;
}>;

/**
 * Produce a slug that is guaranteed unique across the products collection.
 * - `desired` is the raw text to slugify (the admin's slug input, or the name).
 * - `excludeId` lets an edit ignore the product's own current slug, so
 *   re-saving without changing the slug doesn't trip the uniqueness check.
 */
async function generateUniqueProductSlug(
  desired: string,
  excludeId?: string,
): Promise<string> {
  const base = slugify(desired) || "product";

  // Find every existing slug shaped like "base" or "base-2", "base-3", ...
  const regex = new RegExp(`^${escapeRegex(base)}(-\\d+)?$`, "i");
  const query: Record<string, unknown> = { slug: regex };
  if (excludeId) query._id = { $ne: excludeId };

  const existing = await productModel.find(query).select("slug").lean();
  const taken = existing
    .map((d) => d.slug)
    .filter((s): s is string => typeof s === "string");

  return makeUniqueSlug(base, taken);
}

// Keep derived fields consistent: when a product is sized, the total `stock`
// and the simple `sizes` list are computed from sizeStock; `image` mirrors the
// first gallery image. Mutates and returns the same object.
function deriveVariantFields<T extends Record<string, unknown>>(data: T): T {
  const d = data as Record<string, unknown>;
  if (Array.isArray(d.sizeStock) && d.sizeStock.length > 0) {
    const sizeStock = d.sizeStock as { size?: string; stock?: number }[];
    d.stock = sizeStock.reduce((sum: number, s) => sum + (Number(s.stock) || 0), 0);
    d.sizes = sizeStock.map((s) => s.size);
  }
  if (Array.isArray(d.images) && d.images.length > 0) {
    d.image = (d.images as string[])[0];
  }
  return data;
}

// Normalize Mongoose's optional-size subdoc shape into diffRestock's strict
// { size: string; stock: number } shape (sizeless entries can't match a size).
function toStrictSizeStock(
  arr: { size?: string; stock?: number }[] | undefined,
): { size: string; stock: number }[] {
  return (arr ?? [])
    .filter((s): s is { size: string; stock?: number } => typeof s.size === "string")
    .map((s) => ({ size: s.size, stock: s.stock ?? 0 }));
}

export const productResolvers = {
  Product: {
    id: (parent: HydratedDocument<IProduct>) => parent._id?.toString(),
    slug: (parent: HydratedDocument<IProduct>) => parent.slug ?? null,
    category: (parent: HydratedDocument<IProduct>) => {
      const cat = parent.category;
      if (!cat || cat instanceof Types.ObjectId || !cat.name) return null;
      return {
        id: cat._id?.toString(),
        name: cat.name,
        slug: cat.slug,
        description: cat.description ?? null,
        productCount: 0,
      };
    },
  },

  Query: {
    products: async () => {
      await connectDB();

      try {
        const products = await productModel.find().sort({ _id: -1 }).populate("category");
        // ✅ filter out products with broken category refs
        return products.filter((p) => p.category != null);
      } catch (error) {
        console.error(error);
        throw new Error("Failed to fetch products");
      }
    },

    // ✅ Paginated + server-filtered listing for the shop & search pages.
    // Filtering, sorting, and paging happen in MongoDB so the client never
    // downloads the whole catalog.
    productsPage: async (
      _: unknown,
      {
        filter = {},
        page = 1,
        limit = 12,
      }: {
        filter?: {
          search?: string;
          category?: string;
          minPrice?: number;
          maxPrice?: number;
          sizes?: string[];
          sort?: string;
        };
        page?: number;
        limit?: number;
      },
    ) => {
      await connectDB();

      const safePage = Math.max(1, Math.floor(page || 1));
      const safeLimit = Math.min(60, Math.max(1, Math.floor(limit || 12)));

      // Only consider products whose category still exists (mirrors the old
      // products query that filtered out broken refs — and keeps counts honest).
      const validCats = await categoryModel.find().select("_id name slug").lean();
      const validCatIds = validCats.map((c) => c._id);

      const query: Record<string, unknown> = { category: { $in: validCatIds } };

      // Category by slug.
      if (filter.category && filter.category !== "all") {
        const cat = validCats.find((c) => c.slug === filter.category);
        // Unknown slug → no results (rather than silently ignoring the filter).
        query.category = cat ? cat._id : { $in: [] };
      }

      // Text search across product name OR category name.
      if (filter.search && filter.search.trim()) {
        const rx = new RegExp(escapeRegex(filter.search.trim()), "i");
        const matchedCatIds = validCats
          .filter((c) => rx.test(c.name ?? ""))
          .map((c) => c._id);
        const baseCat = query.category; // preserve the category constraint
        query.$and = [
          { category: baseCat },
          { $or: [{ name: rx }, { category: { $in: matchedCatIds } }] },
        ];
        delete query.category;
      }

      // Price range.
      if (typeof filter.minPrice === "number" || typeof filter.maxPrice === "number") {
        const price: Record<string, number> = {};
        if (typeof filter.minPrice === "number") price.$gte = filter.minPrice;
        if (typeof filter.maxPrice === "number") price.$lte = filter.maxPrice;
        query.price = price;
      }

      // Sizes: keep products offering any of the selected sizes.
      if (Array.isArray(filter.sizes) && filter.sizes.length > 0) {
        query.sizes = { $in: filter.sizes };
      }

      // Sort.
      let sort: Record<string, 1 | -1>;
      switch (filter.sort) {
        case "price-asc":
          sort = { price: 1 };
          break;
        case "price-desc":
          sort = { price: -1 };
          break;
        default: // "newest"
          sort = { isNew: -1, _id: -1 };
      }

      const total = await productModel.countDocuments(query);
      const items = await productModel
        .find(query)
        .sort(sort)
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .populate("category");

      return {
        items,
        total,
        page: safePage,
        pages: Math.max(1, Math.ceil(total / safeLimit)),
      };
    },

    product: async (_: unknown, { id }: { id: string }) => {
      await connectDB();

      const product = await productModel.findById(id).populate("category");

      if (!product) {
        throw new Error("Product not found");
      }

      return product;
    },

    // ✅ Pre-checkout availability check.
    checkStock: async (
      _: unknown,
      { items }: { items: Array<{ product: string; quantity: number; size?: string }> },
    ) => {
      await connectDB();

      const ids = items.map((i) => i.product);
      const products = await productModel
        .find({ _id: { $in: ids } })
        .select("name stock sizeStock")
        .lean();

      const byId = new Map(products.map((p) => [p._id.toString(), p]));

      return items.map((i) => {
        const p = byId.get(i.product);
        // If the product is sized and a size was chosen, check THAT size's stock.
        let available = p?.stock ?? 0;
        if (p?.sizeStock?.length && i.size) {
          const row = p.sizeStock.find((s) => s.size === i.size);
          available = row?.stock ?? 0;
        }
        return {
          product: i.product,
          name: p?.name ?? null,
          available,
          requested: i.quantity,
          ok: available >= i.quantity,
        };
      });
    },

    // ✅ Public product page lookup by slug, with id fallback.
    // New URLs are /product/<slug>; old /product/<mongoId> links still resolve.
    productBySlug: async (_: unknown, { slug }: { slug: string }) => {
      await connectDB();

      let product = await productModel.findOne({ slug }).populate("category");

      // Fallback: the value looks like a Mongo ObjectId (an old-style link)
      if (!product && mongoose.isValidObjectId(slug)) {
        product = await productModel.findById(slug).populate("category");
      }

      if (!product) {
        throw new Error("Product not found");
      }

      return product;
    },
  },

  Mutation: {
    // ✅ CREATE PRODUCT (ADMIN)
    createProduct: async (_: unknown, args: ProductMutationInput, context: GraphqlContext) => {
      await connectDB();

      // 🔒 Protect route
      if (
        !context.user ||
        !["admin", "superadmin"].includes(context.user.role)
      ) {
        throw new Error("Unauthorized");
      }

      // Use the admin-provided slug if present, otherwise derive from the name.
      // Either way we run it through the uniqueness guard.
      const slug = await generateUniqueProductSlug(args.slug || args.name || "");

      const newProduct = await productModel.create(
        deriveVariantFields({
          ...args,
          slug,
          createdBy: context.user?.id,
        }),
      );

      return await newProduct.populate("category");
    },

    // ✅ UPDATE PRODUCT
    updateProduct: async (
      _: unknown,
      { id, ...rest }: ProductMutationInput & { id: string },
      context: GraphqlContext,
    ) => {
      await connectDB();

      if (
        !context.user ||
        !["admin", "superadmin"].includes(context.user.role)
      ) {
        throw new Error("Unauthorized");
      }

      // ✅ Validate category if provided
      if (rest.category) {
        const exists = await categoryModel.findById(rest.category);
        if (!exists) {
          throw new Error("Invalid category");
        }
      }

      // Only update the fields that were actually sent.
      const updates: Record<string, unknown> = {};
      for (const key of [
        "name",
        "description",
        "price",
        "image",
        "images",
        "stock",
        "category",
        "isNew",
        "sizes",
        "sizeStock",
        "colors",
        "sizeGuide",
        "materials",
        "sizingFit",
        "careInstructions",
      ] as const) {
        if (rest[key] !== undefined) updates[key] = rest[key];
      }

      // Keep stock/sizes/image in sync with sizeStock & images.
      deriveVariantFields(updates);

      // Slug only changes when the admin explicitly provides one, so existing
      // SEO URLs aren't silently broken on every edit.
      if (rest.slug !== undefined && rest.slug !== "") {
        updates.slug = await generateUniqueProductSlug(rest.slug, id);
      }

      // Snapshot stock BEFORE the update so we can detect a 0 → in-stock
      // transition and notify back-in-stock waiters.
      const before = await productModel
        .findById(id)
        .select("stock sizeStock")
        .lean();

      const updatedProduct = await productModel
        .findByIdAndUpdate(id, updates, { new: true, runValidators: true })
        .populate("category");

      if (!updatedProduct) {
        throw new Error("Product not found");
      }

      // Fire back-in-stock emails for anything that just came back. Awaited
      // (serverless drops un-awaited promises) but isolated — must never break
      // the save.
      if (before) {
        try {
          const restock = diffRestock(
            { stock: before.stock, sizeStock: toStrictSizeStock(before.sizeStock) },
            { stock: updatedProduct.stock, sizeStock: toStrictSizeStock(updatedProduct.sizeStock) },
          );
          await fulfillStockAlerts(id, restock);
        } catch (e) {
          console.error("Back-in-stock notify failed:", e);
        }
      }

      return updatedProduct;
    },

    // ✅ DELETE PRODUCT
    deleteProduct: async (_: unknown, { id }: { id: string }, context: GraphqlContext) => {
      await connectDB();

      if (
        !context.user ||
        !["admin", "superadmin"].includes(context.user.role)
      ) {
        throw new Error("Unauthorized");
      }

      const deleted = await productModel.findByIdAndDelete(id);

      if (!deleted) {
        throw new Error("Product not found");
      }

      return deleted;
    },

    // ✅ ONE-TIME BACKFILL (ADMIN): give every slug-less product a slug.
    backfillProductSlugs: async (_: unknown, __: unknown, context: GraphqlContext) => {
      await connectDB();

      if (
        !context.user ||
        !["admin", "superadmin"].includes(context.user.role)
      ) {
        throw new Error("Unauthorized");
      }

      // Products missing a slug
      const missing = await productModel.find({
        $or: [{ slug: { $exists: false } }, { slug: null }, { slug: "" }],
      });

      // Slugs already in use (so we don't create duplicates)
      const withSlug = await productModel
        .find({ slug: { $nin: [null, ""] } })
        .select("slug")
        .lean();
      const taken = new Set(
        withSlug
          .map((d) => d.slug)
          .filter((s): s is string => typeof s === "string"),
      );

      let count = 0;
      for (const product of missing) {
        const slug = makeUniqueSlug(product.name, taken);
        product.slug = slug;
        taken.add(slug);
        await product.save();
        count++;
      }

      return count;
    },
  },
};
