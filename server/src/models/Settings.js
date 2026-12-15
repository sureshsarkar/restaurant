import mongoose from 'mongoose';
import { DEFAULT_CURRENCY, DEFAULT_TIMEZONE } from '@rms/shared';
const { Schema } = mongoose;

// Tax rules are fully configurable - never hardcode GST. Rates are basis points (500 = 5%, 1800 = 18%).
const settingsSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, unique: true },
    currency: { type: String, default: DEFAULT_CURRENCY },
    timezone: { type: String, default: DEFAULT_TIMEZONE },
    language: { type: String, enum: ['en', 'hi'], default: 'en' },
    hours: [{ day: Number, open: String, close: String, closed: Boolean, _id: false }],
    taxRules: [{ key: String, name: String, components: [{ name: String, rateBp: Number, _id: false }], inclusive: { type: Boolean, default: false }, _id: false }],
    invoice: { prefix: { type: String, default: 'INV' }, nextNumber: { type: Number, default: 1 }, footer: String },
    payment: { razorpayEnabled: { type: Boolean, default: true }, allowPayAtCounter: { type: Boolean, default: true }, allowPayAfterDining: { type: Boolean, default: true }, tipOptionsPercent: { type: [Number], default: [0, 5, 10] } },
    voice: { enabled: { type: Boolean, default: true }, language: { type: String, enum: ['en', 'hi'], default: 'en' }, volume: { type: Number, default: 1 } },
    notifications: { sound: { type: Boolean, default: true }, browser: { type: Boolean, default: true } },
    orders: { autoAccept: { type: Boolean, default: true }, requirePrepayment: { type: Boolean, default: false }, delayedAfterMin: { type: Number, default: 25 } },
    stations: { type: [{ key: String, name: String, _id: false }], default: [{ key: 'main', name: 'Main Kitchen' }] },
    theme: { primary: { type: String, default: '#f97316' }, mode: { type: String, enum: ['light', 'dark', 'system'], default: 'system' } },
    pos: { requireRegister: { type: Boolean, default: false }, maxDiscountPercent: { type: Number, default: 100, min: 0, max: 100 } },
    // Loyalty: points are integers. Money is paise. 1 point = pointValue paise when redeemed.
    loyalty: {
      enabled: { type: Boolean, default: true }, pointsPer100: { type: Number, default: 10, min: 0 }, pointValue: { type: Number, default: 10, min: 1 }, minRedeem: { type: Number, default: 100, min: 1 }, birthdayBonus: { type: Number, default: 100, min: 0 },
      tiers: { type: [{ name: { type: String, enum: ['silver', 'gold', 'platinum'] }, minSpent: Number, discountPercent: { type: Number, default: 0 }, _id: false }], default: [{ name: 'silver', minSpent: 500000, discountPercent: 0 }, { name: 'gold', minSpent: 2000000, discountPercent: 3 }, { name: 'platinum', minSpent: 5000000, discountPercent: 5 }] },
    },
    reservations: { durationMin: { type: Number, default: 90, min: 30, max: 360 }, graceMin: { type: Number, default: 15, min: 0, max: 120 }, holdWindowMin: { type: Number, default: 30, min: 0, max: 240 } },
    printer: { width: { type: String, enum: ['58mm', '80mm', 'a4'], default: '80mm' }, autoPrintKot: { type: Boolean, default: false } },
  },
  { timestamps: true },
);

export const Settings = mongoose.model('Settings', settingsSchema);
