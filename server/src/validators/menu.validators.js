import { z } from 'zod';
import { objectId, pageQuery } from './common.js';
import { imageRef, paise } from './common2.js';

export const categoryBody = z.object({
  branch: objectId.optional(),
  parent: objectId.nullable(),
  name: z.string().trim().min(1).max(60),
  nameHi: z.string().trim().max(60),
  image: imageRef.nullable(),
  sortOrder: z.number().int().min(0).max(9999),
  isActive: z.boolean(),
});
export const createCategorySchema = { body: categoryBody.partial().required({ name: true }) };
export const updateCategorySchema = { params: z.object({ id: objectId }), body: categoryBody.omit({ branch: true }).partial() };
export const listCategoriesSchema = { query: z.object({ branch: objectId.optional(), all: z.enum(['true', 'false']).optional() }) };

const variant = z.object({
  _id: objectId.optional(),
  kind: z.enum(['size', 'addon']),
  name: z.string().trim().min(1).max(60),
  nameHi: z.string().trim().max(60).optional(),
  priceDelta: z.number().int().min(-100_000_000).max(100_000_000).default(0),
  isDefault: z.boolean().default(false),
  isAvailable: z.boolean().default(true),
  sortOrder: z.number().int().min(0).default(0),
});

const strList = z.array(z.string().trim().min(1).max(60)).max(30);

export const itemBody = z.object({
  branch: objectId.optional(),
  category: objectId,
  name: z.string().trim().min(1).max(100),
  nameHi: z.string().trim().max(100),
  description: z.string().trim().max(1000),
  images: z.array(imageRef).max(5),
  basePrice: paise,
  isVeg: z.boolean(),
  isBestseller: z.boolean(),
  isRecommended: z.boolean(),
  ingredients: strList,
  allergens: strList,
  prepTimeMin: z.number().int().min(1).max(240),
  station: z.string().regex(/^[a-z0-9_-]{2,20}$/),
  taxCategory: z.string().regex(/^[a-z0-9_-]{2,30}$/),
  isAvailable: z.boolean(),
  isActive: z.boolean(),
  offer: z.object({ type: z.enum(['percent', 'flat']), value: z.number().int().min(1) }).nullable(),
  variants: z.array(variant).max(40),
});

const variantsOk = (b) => {
  if (!b.variants) return true;
  const sizes = b.variants.filter((v) => v.kind === 'size');
  return sizes.filter((v) => v.isDefault).length <= 1;
};
const offerOk = (b) => !b.offer || b.offer.type !== 'percent' || b.offer.value <= 100;

export const createItemSchema = {
  body: itemBody.partial().required({ category: true, name: true, basePrice: true })
    .refine(variantsOk, { message: 'Only one size can be the default' }).refine(offerOk, { message: 'Percent offer cannot exceed 100' }),
};
export const updateItemSchema = {
  params: z.object({ id: objectId }),
  body: itemBody.omit({ branch: true }).partial().refine(variantsOk, { message: 'Only one size can be the default' }).refine(offerOk, { message: 'Percent offer cannot exceed 100' }),
};
export const availabilitySchema = { params: z.object({ id: objectId }), body: z.object({ isAvailable: z.boolean() }) };
export const listItemsSchema = {
  query: z.object({
    page: pageQuery.page,
    limit: z.coerce.number().int().min(1).max(200).optional(),
    branch: objectId.optional(), category: objectId.optional(), search: z.string().trim().max(80).optional(),
    veg: z.enum(['true', 'false']).optional(), available: z.enum(['true', 'false']).optional(),
    all: z.enum(['true', 'false']).optional(),
  }),
};
