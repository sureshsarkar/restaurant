export const ORDER_STATUS = Object.freeze({
  PLACED: 'placed',
  CONFIRMED: 'confirmed',
  PREPARING: 'preparing',
  READY: 'ready',
  SERVED: 'served',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
});

// Allowed forward transitions (cancellation is allowed from any non-terminal state).
export const ORDER_TRANSITIONS = Object.freeze({
  placed: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['served', 'cancelled'],
  served: ['completed'],
  completed: [],
  cancelled: [],
});

export const PAYMENT_STATUS = Object.freeze({
  UNPAID: 'unpaid',
  PENDING: 'pending',
  PARTIAL: 'partial',
  PAID: 'paid',
  FAILED: 'failed',
  REFUNDED: 'refunded',
  PARTIALLY_REFUNDED: 'partially_refunded',
});

export const PAYMENT_METHODS = ['upi', 'gpay', 'phonepe', 'paytm', 'debit_card', 'credit_card', 'netbanking', 'cash', 'pay_at_counter', 'pay_after_dining'];

export const TABLE_STATUS = Object.freeze({
  AVAILABLE: 'available', // green
  OCCUPIED: 'occupied', // red
  RESERVED: 'reserved', // yellow
  PREPARING: 'preparing', // blue
  BILL_REQUESTED: 'bill_requested', // purple
  UNAVAILABLE: 'unavailable', // gray (cleaning / out of service)
});

export const ORDER_TYPES = ['dine_in', 'takeaway', 'counter', 'delivery'];
export const SERVICE_REQUEST_KINDS = ['waiter', 'water', 'bill', 'assistance', 'cleaning'];
export const ORDER_TYPE_LABELS = Object.freeze({ dine_in: 'Dine-in', takeaway: 'Takeaway', counter: 'Counter', delivery: 'Delivery' });
export const DEFAULT_CURRENCY = 'INR';
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';
export const LANGUAGES = ['en', 'hi'];

export const EXPENSE_CATEGORIES = ['electricity', 'water', 'gas', 'rent', 'salary', 'raw_material', 'maintenance', 'marketing', 'packaging', 'other'];
export const EXPENSE_CATEGORY_LABELS = Object.freeze({ electricity: 'Electricity', water: 'Water', gas: 'Gas / fuel', rent: 'Rent', salary: 'Salaries', raw_material: 'Raw material', maintenance: 'Maintenance', marketing: 'Marketing', packaging: 'Packaging', other: 'Other' });
